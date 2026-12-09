import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getSimulator } from 'appium-ios-simulator';
import { RemoteDebugger } from 'appium-remote-debugger';

const udid = process.env.UDID;
const origin = 'https://ajaniflow.com';
const evidence = join(process.env.RUNNER_TEMP, 'karol-evidence');
const clip = '/videos/testimonials/karol-granker';
const video = 'document.querySelector(\'video[aria-label="Karol client testimonial video"]\')';
const card = `document.querySelector('[aria-label="3 of 5: Karol client testimonial video"]')`;
const carousel = `document.querySelector('[data-testid="testimonial-carousel"]')`;
const poster = `(${card})?.querySelector('button[aria-label^="Play Karol"]')`;
const ask = (code, options) => inspector.execute(code, undefined, options);

function screenshot(filename) {
  execFileSync('xcrun', ['simctl', 'io', udid, 'screenshot', '--mask=black', join(evidence, filename)], {
    stdio: 'inherit',
    timeout: 60000,
  });
}

async function until(description, predicate, seconds = 30) {
  const deadline = Date.now() + seconds * 1000;
  let lastError;
  do {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(500);
  } while (Date.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`, { cause: lastError });
}

console.log('Finding the Mobile Safari Web Inspector socket');
const simulator = await getSimulator(udid);
const socketPath = await until('the iPhone Simulator Web Inspector socket', () => simulator.getWebInspectorSocket());
const inspector = new RemoteDebugger({
  socketPath,
  bundleId: 'com.apple.mobilesafari',
  platformVersion: '26.5',
  isSafari: true,
  includeSafari: true,
  targetCreationTimeoutMs: 45000,
});

try {
  await inspector.connect(45000);
  const page = await until('the live page in the Mobile Safari app', async () =>
    (await inspector.selectApp(null, 2))
      .find(page => page.bundleId === 'com.apple.mobilesafari' && page.url?.startsWith(origin + '/'))
  );
  const [appId, pageId] = String(page.id).split('.');
  await inspector.selectPage(appId, pageId, true);
  const ua = await ask('navigator.userAgent');
  assert.match(ua, /iPhone.*Safari/i);
  assert.equal(await ask('location.origin'), origin);
  console.log('Inspecting the running Mobile Safari app:', ua);

  const blocked = await ask(`window.__youtubeProbe = 'pending';
    fetch('https://www.youtube.com/favicon.ico', { mode: 'no-cors', cache: 'no-store' })
      .then(() => { window.__youtubeProbe = 'reachable'; })
      .catch(() => { window.__youtubeProbe = 'blocked'; });
    window.__youtubeProbe`);
  assert.equal(blocked, 'pending');
  await until('YouTube request to fail in the same Safari tab', async () =>
    (await ask('window.__youtubeProbe')) === 'blocked'
  );

  await until('the client proof carousel', () => ask(`Boolean(${carousel})`));
  await ask(`${carousel}.scrollIntoView({ block: 'start', behavior: 'instant' }); true`);
  await until('the moving carousel to reach Karol', () => ask(`${carousel}.dataset.activeIndex === '2'`), 45);
  await ask(`${carousel}.querySelector('button[aria-label="Pause client proof scroll"]')?.click(); true`);
  await until('Karol to settle and its poster to decode', () => ask(`(() => {
    const button = ${poster};
    if (!button) return false;
    const images = Array.from(button.querySelectorAll('img'));
    return images.length > 0 && images.every(img =>
      img.complete && img.naturalWidth > 0 && new URL(img.currentSrc || img.src).origin === location.origin);
  })()`));
  await ask(`(${poster}).scrollIntoView({ block: 'center', behavior: 'instant' }); true`);
  const center = await ask(`(() => {
    const button = ${poster};
    const icon = button.querySelector('span[aria-hidden="true"]');
    const a = button.getBoundingClientRect();
    const b = icon.getBoundingClientRect();
    return { x: Math.abs((a.left + a.right - b.left - b.right) / 2),
             y: Math.abs((a.top + a.bottom - b.top - b.bottom) / 2) };
  })()`);
  assert.ok(center.x < 1 && center.y < 1, JSON.stringify(center));
  screenshot('03-karol-native-poster.png');

  await ask(`(${poster}).click(); true`, { emulateUserGesture: true });
  await until('the video to advance in native Safari', () => ask(`(() => {
    const media = ${video};
    return Boolean(media && !media.paused && media.currentTime > 0.5 && media.readyState >= 2);
  })()`));
  const playback = await ask(`(() => {
    const media = ${video};
    return { controls: media.controls, inline: media.playsInline, source: media.currentSrc,
      duration: media.duration, caption: media.querySelector('track').src, iframes: ${card}.querySelectorAll('iframe').length };
  })()`);
  assert.equal(playback.source, origin + clip + '.mp4');
  assert.equal(playback.caption, origin + clip + '.vtt');
  assert.equal(playback.controls && playback.inline && playback.iframes === 0, true);
  assert.ok(playback.duration > 184 && playback.duration < 186);
  console.log('Native Safari playback with YouTube blocked:', JSON.stringify(playback));
  screenshot('04-karol-native-playing.png');

  await ask(`${video}.currentTime = 113; true`);
  const seek = await until('playback after seeking to 1:53', () => ask(`(() => {
    const media = ${video};
    return !media.seeking && !media.paused && media.readyState >= 2 && media.currentTime >= 113.15 && media.currentTime;
  })()`));
  console.log('Native Safari seek reached', seek, 'seconds');
  screenshot('05-karol-native-seek.png');

  await ask(`(() => {
    const media = ${video};
    media.pause();
    media.textTracks[0].mode = 'showing';
    media.currentTime = 2;
    return true;
  })()`);
  const caption = await until('a visible English caption at 0:02', () => ask(`(() => {
    const media = ${video};
    const track = media.textTracks[0];
    const text = Array.from(track.activeCues || []).map(cue => cue.text).join(' ');
    return !media.seeking && track.mode === 'showing' && text.includes('Hello, everyone.') && text;
  })()`));
  console.log('Native Safari English cue:', caption);
  screenshot('06-karol-native-english-captions.png');
} catch (error) {
  try { screenshot('99-karol-native-diagnostic.png'); } catch (captureError) { console.error(captureError); }
  throw error;
} finally {
  await inspector.disconnect();
}
