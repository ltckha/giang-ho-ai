// Quay video máy tự chơi (dọc 9:16) để làm clip cho kênh Gọn.
// Không phải code game: chỉ mở bản build trong dist/, bật bot, quay màn hình.
// Cách chạy: npm run build && node tools/record_gameplay.cjs [số giây, mặc định 40] [thư mục ra, mặc định video_out] [màn 1|2|3 hoặc mã màn vd street_tran_phu_t1]
// Màn phố thật: dùng máy tự chơi của chế độ LIVE (?quay=<mã màn>), ẩn khung LIVE.
// Thêm --cao-trao=<giây clip> (vd --cao-trao=40): quay dài, máy tự tìm 3 giây cao trào nhất (diệt nhiều quái, trùm, thắng màn)
//   đưa lên đầu clip, sau đó là đoạn dẫn tới cao trào; ra 1 clip đúng số giây đó (công thức "3 giây đầu cao trào", docs/VIDEO_QUY_CHUAN.md).
// Cần: Playwright + Chromium (đã có trong máy phiên cloud), ffmpeg để đổi sang mp4.
const http = require('http'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
// Ưu tiên Playwright cài sẵn trong máy (khớp trình duyệt và ffmpeg quay video); không có thì dùng bản của dự án
let chromium;
try { chromium = require(path.join(execFileSync('npm', ['root', '-g']).toString().trim(), 'playwright')).chromium; }
catch { chromium = require('playwright').chromium; }
const flags = process.argv.filter(a => a.startsWith('--'));
process.argv = process.argv.filter(a => !a.startsWith('--'));
const hookClip = Number((flags.find(f => f.startsWith('--cao-trao=')) || '').split('=')[1] || 0);
const seconds = Number(process.argv[2] || 40);
const outDir = path.resolve(process.argv[3] || 'video_out');
const skipSec = Number(process.argv[5] || 3); // bỏ bớt mấy giây đầu (màn hình tải, chọn tiệm)
const stageArg = process.argv[4] || '1';
const stageCode = /^(street_|stage_)/.test(stageArg) ? stageArg : null; // mã màn bất kỳ → chế độ quay của LIVE
const stageNo = ['2', '3'].includes(stageArg) ? Number(stageArg) : 1; // màn cần quay (1, 2 hoặc 3)
const root = path.resolve(__dirname, '..', 'dist');
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' }); r.end(d); }); }).listen(0);
(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const port = srv.address().port;
  // Dùng Chromium có sẵn nếu bản Playwright của dự án không tìm thấy trình duyệt của nó
  let browser;
  // Cho phép phát tiếng không cần chạm (chỉ trong trình duyệt quay)
  const launchArgs = ['--autoplay-policy=no-user-gesture-required'];
  try { browser = await chromium.launch({ args: launchArgs }); }
  catch (e) {
    const fallback = process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium/chrome-linux/chrome';
    const alt = ['/opt/pw-browsers/chromium', fallback].find(p => fs.existsSync(p));
    if (!alt) throw e;
    browser = await chromium.launch({ executablePath: alt, args: launchArgs });
  }
  // Quay ở 540x960 (khung điện thoại), ffmpeg phóng lên 1080x1920 khi xuất
  const ctx = await browser.newContext({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, recordVideo: { dir: outDir, size: { width: 540, height: 960 } } });
  const videoStart = Date.now(); // video bắt đầu quay lúc mở trang
  const page = await ctx.newPage();
  await page.route('**/*', rt => rt.request().url().startsWith(`http://localhost:${port}`) ? rt.continue() : rt.abort());
  // Bỏ qua hướng dẫn lần đầu, mở sẵn đủ 3 tiệm (chỉ trong trình duyệt quay, không đụng máy người chơi)
  await page.addInitScript(() => {
    try {
      localStorage.setItem('giang_ho_ai_thu_thanh_save_v1', JSON.stringify({ version: 1, unlockedStage: 3, starsByStage: {}, bestLivesByStage: {}, tutorialDone: true, updatedAt: Date.now() }));
    } catch (e) {}
  });
  // Thu tiếng game: nhạc nền + tiếng hiệu ứng đều là Web Audio tự tạo trong code. Mỗi khi game nối tiếng ra loa,
  // nối thêm 1 nhánh vào bộ ghi âm của trang (MediaRecorder). Hết giờ lấy file tiếng ra, ghép vào video bằng ffmpeg.
  await page.addInitScript(() => {
    const recs = [];
    window.__gonAudio = recs;
    const orig = AudioNode.prototype.connect;
    const taps = new WeakMap();
    AudioNode.prototype.connect = function (dest, ...rest) {
      const out = orig.call(this, dest, ...rest);
      try {
        if (dest instanceof AudioDestinationNode) {
          const c = this.context;
          let tap = taps.get(c);
          if (!tap) {
            tap = c.createMediaStreamDestination();
            taps.set(c, tap);
            const rec = { start: Date.now(), chunks: [], mr: new MediaRecorder(tap.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192000 }) };
            rec.mr.ondataavailable = (e) => { if (e.data.size) rec.chunks.push(e.data); };
            rec.mr.start(1000);
            recs.push(rec);
          }
          orig.call(this, tap);
        }
      } catch (e) { /* không thu được thì vẫn quay hình */ }
      return out;
    };
  });
  // ?video=1&bot=1: bot tự chơi, tốc độ x2, ẩn nút gỡ lỗi (Antigravity làm)
  if (stageCode) {
    await page.goto(`http://localhost:${port}/?quay=${encodeURIComponent(stageCode)}`);
    await page.waitForTimeout(2500); // máy chơi nháp chọn cách đặt món
    await page.keyboard.press('Shift').catch(() => {}); // 1 lần bấm phím vô hại để trình duyệt mở nhạc nền
  } else {
    await page.goto(`http://localhost:${port}/?bot=1&video=1`);
    await page.waitForTimeout(2500);
    await page.getByTestId(`btn-start-stage-${stageNo}`).click();
    await page.waitForTimeout(800);
    await page.getByTestId('btn-call-wave').click().catch(() => {});
  }
  // Ghi diễn biến trận mỗi 1/4 giây (quái bị diệt, trùm, thắng) để tìm khoảnh khắc cao trào
  const samples = [];
  const endAt = Date.now() + seconds * 1000;
  while (Date.now() < endAt) {
    const s = await page.evaluate(() => {
      const e = window.__TD_SCENE__ && window.__TD_SCENE__.engine;
      if (!e) return null;
      return { uids: e.enemies.map(x => x.uid), boss: e.enemies.some(x => x.trait === 'boss'), lives: e.lives, status: e.status };
    }).catch(() => null);
    if (s) samples.push({ t: Date.now(), ...s });
    await page.waitForTimeout(250);
  }
  // Dừng thu tiếng, lấy từng file (nhạc nền, tiếng hiệu ứng) kèm lúc bắt đầu
  const audios = await page.evaluate(async () => {
    const out = [];
    for (const r of window.__gonAudio || []) {
      await new Promise((ok) => { r.mr.onstop = ok; r.mr.stop(); });
      const buf = new Uint8Array(await new Blob(r.chunks, { type: 'audio/webm' }).arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      out.push({ start: r.start, b64: btoa(bin) });
    }
    return out;
  }).catch(() => []);
  const video = page.video();
  await ctx.close(); await browser.close(); srv.close();
  const webm = await video.path();
  const mp4 = path.join(outDir, `gameplay_${stageCode ?? 'man' + stageNo}_${new Date().toISOString().replace(/[:.]/g, '-')}.mp4`);
  // Ghi file tiếng ra đĩa, lùi đúng độ trễ so với lúc bắt đầu quay hình
  const tracks = audios.filter(a => a.b64).map((a, i) => {
    const f = path.join(outDir, `_tieng_${i}.webm`);
    fs.writeFileSync(f, Buffer.from(a.b64, 'base64'));
    return { f, delayMs: Math.max(0, a.start - videoStart) };
  });
  // bỏ mấy giây đầu (màn hình tải), xuất mp4 H.264 dọc 1080x1920, 30 khung/giây, tiếng AAC
  const args = ['-y', '-loglevel', 'error', '-i', webm];
  for (const t of tracks) args.push('-i', t.f);
  const vf = `[0:v]trim=start=${skipSec},setpts=PTS-STARTPTS,fps=30,scale=1080:1920:flags=lanczos[v]`;
  if (tracks.length) {
    const parts = tracks.map((t, i) => `[${i + 1}:a]aresample=48000,adelay=${t.delayMs}|${t.delayMs}[a${i}]`);
    const mix = tracks.length > 1 ? `${tracks.map((_, i) => `[a${i}]`).join('')}amix=inputs=${tracks.length}:normalize=0[am]` : `[a0]anull[am]`;
    // cắt tiếng cùng chỗ với hình, nâng nhẹ âm lượng cho nghe rõ trên điện thoại
    const af = `[am]atrim=start=${skipSec},asetpts=PTS-STARTPTS,loudnorm=I=-16:TP=-1.5:LRA=11[a]`;
    args.push('-filter_complex', [vf, ...parts, mix, af].join(';'), '-map', '[v]', '-map', '[a]', '-c:a', 'aac', '-b:a', '192k', '-shortest');
  } else {
    args.push('-filter_complex', vf, '-map', '[v]');
  }
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4);
  execFileSync('ffmpeg', args);
  fs.unlinkSync(webm);
  for (const t of tracks) fs.unlinkSync(t.f);
  if (!tracks.length) console.log('Lưu ý: không thu được tiếng (clip chỉ có hình).');
  if (hookClip > 0) cutHook(mp4, samples, videoStart);
  console.log('Đã quay:', mp4);
})();

// Chấm điểm từng lúc: mỗi quái bị diệt +1, có trùm trên sân +2 (màn trùm phố ưu tiên cảnh có trùm), thắng màn +4, mất mạng giữ tiệm +1 (gay cấn)
function cutHook(mp4, samples, videoStart) {
  const pts = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    const now = new Set(b.uids);
    const gone = a.uids.filter(u => !now.has(u)).length;
    const lost = Math.max(0, a.lives - b.lives);
    let score = Math.max(0, gone - (lost ? 1 : 0)) + (b.boss ? 2 : 0) + lost;
    if (a.status === 'playing' && b.status === 'won') score += 4;
    pts.push({ t: (b.t - videoStart) / 1000 - skipSec, score });
  }
  const bossAt = pts.find((p, i) => samples[i + 1].boss);
  const wonAt = pts.find((p, i) => samples[i].status === 'playing' && samples[i + 1].status === 'won');
  console.log(`Trùm lên sân: ${bossAt ? 'giây ' + bossAt.t.toFixed(1) : 'không'} · Thắng màn: ${wonAt ? 'giây ' + wonAt.t.toFixed(1) : 'chưa'}`);
  const dur = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4]).toString());
  const hook = 3;
  let best = { s: -1, t: 0 };
  for (let t = 1; t + hook <= dur - 0.5; t += 0.25) {
    const s = pts.filter(p => p.t >= t && p.t < t + hook).reduce((n, p) => n + p.score, 0);
    if (s > best.s) best = { s, t };
  }
  const hs = best.t, he = hs + hook;
  const be = Math.min(dur, he + 2), bs = Math.max(0, be - (hookClip - hook));
  const out = mp4.replace(/\.mp4$/, `_caotrao${hookClip}s.mp4`);
  const fc = [
    `[0:v]trim=${hs}:${he},setpts=PTS-STARTPTS[v0]`, `[0:a]atrim=${hs}:${he},asetpts=PTS-STARTPTS,afade=t=out:st=${hook - 0.08}:d=0.08[a0]`,
    `[0:v]trim=${bs}:${be},setpts=PTS-STARTPTS[v1]`, `[0:a]atrim=${bs}:${be},asetpts=PTS-STARTPTS,afade=t=in:d=0.08[a1]`,
    '[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]',
  ].join(';');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]);
  fs.unlinkSync(mp4);
  console.log(`Cao trào giây ${hs.toFixed(1)}–${he.toFixed(1)} (điểm ${best.s.toFixed(1)}), thân clip giây ${bs.toFixed(1)}–${be.toFixed(1)}`);
  console.log('Clip:', out);
}
