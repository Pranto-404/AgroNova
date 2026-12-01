// Live camera video from the AgroNova camera bridge (go2rtc), played in our own
// <video> element over go2rtc's MSE WebSocket. Because the video is ours, a photo
// can be taken straight from it with a canvas, which works even when the bridge
// has no ffmpeg (go2rtc's /api/frame.jpeg needs ffmpeg for H.264 cameras).

const CODECS = ["avc1.640029", "avc1.64002A", "avc1.640033", "hvc1.1.6.L153.B0"];

function mediaSource() {
  return window.ManagedMediaSource || window.MediaSource || null;
}

/** Play the bridge stream in `video`. Returns a stop() function. */
export function playLive(video, base, { src = "agronova", onError } = {}) {
  const MS = mediaSource();
  if (!MS) {
    onError?.(new Error("This browser cannot play the live stream"));
    return () => {};
  }
  const ms = new MS();
  const queue = [];
  let ws = null;
  let sb = null;
  let stopped = false;
  let objectUrl = "";
  const fail = error => { if (!stopped) onError?.(error); };

  function pump() {
    if (!sb || sb.updating || !queue.length || ms.readyState !== "open") return;
    try {
      sb.appendBuffer(queue.shift());
    } catch (error) {
      if (error.name === "QuotaExceededError") queue.length = 0;
      else fail(error);
    }
  }

  function onUpdateEnd() {
    const ranges = sb.buffered;
    if (ranges.length) {
      const start = ranges.start(0);
      const end = ranges.end(ranges.length - 1);
      // Stay close to live: jump ahead if we fall behind, and drop old video.
      if (end - video.currentTime > 2 || video.currentTime < start) video.currentTime = Math.max(start, end - 0.5);
      if (video.currentTime - start > 20) {
        try { sb.remove(start, video.currentTime - 10); return; } catch { /* try again next time */ }
      }
    }
    pump();
  }

  ms.addEventListener("sourceopen", () => {
    if (stopped) return;
    ws = new WebSocket(`${base.replace(/^http/, "ws")}/api/ws?src=${encodeURIComponent(src)}`);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      const codecs = CODECS.filter(codec => MS.isTypeSupported(`video/mp4; codecs="${codec}"`)).join();
      ws.send(JSON.stringify({ type: "mse", value: codecs }));
    };
    ws.onmessage = event => {
      if (typeof event.data !== "string") {
        queue.push(event.data);
        pump();
        return;
      }
      let message = {};
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === "mse" && !sb) {
        try {
          sb = ms.addSourceBuffer(message.value);
          sb.mode = "segments";
          sb.addEventListener("updateend", onUpdateEnd);
        } catch (error) { fail(error); }
      } else if (message.type === "error") {
        fail(new Error(message.value));
      }
    };
    ws.onerror = () => fail(new Error("Could not reach the camera bridge"));
    ws.onclose = () => fail(new Error("The camera stream closed"));
  }, { once: true });

  video.muted = true;
  video.playsInline = true;
  if (window.ManagedMediaSource && MS === window.ManagedMediaSource) {
    video.disableRemotePlayback = true;
    video.srcObject = ms;
  } else {
    objectUrl = URL.createObjectURL(ms);
    video.src = objectUrl;
  }
  video.play().catch(() => {});

  return function stop() {
    if (stopped) return;
    stopped = true;
    if (ws) { ws.onclose = ws.onerror = ws.onmessage = null; ws.close(); }
    video.pause();
    video.removeAttribute("src");
    video.srcObject = null;
    video.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  };
}

function drawVideo(video) {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video, 0, 0);
  return canvas;
}

function waitForPicture(video, ms) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const canvas = video.readyState >= 2 && video.currentTime > 0 ? drawVideo(video) : null;
      if (canvas) { clearInterval(timer); resolve(canvas); }
      else if (Date.now() - started > ms) { clearInterval(timer); reject(new Error("No picture from the camera")); }
    }, 150);
  });
}

async function frameJpeg(base) {
  const response = await fetch(`${base}/api/frame.jpeg?src=agronova`, { cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob());
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext("2d").drawImage(bitmap, 0, 0);
  return canvas;
}

/**
 * Take one photo from the camera bridge as a canvas.
 * Uses `video` if it is already playing the stream, otherwise opens the stream
 * briefly in a hidden video. Falls back to go2rtc's /api/frame.jpeg.
 */
export async function captureFrame(base, video) {
  const ready = drawVideo(video);
  if (ready) return ready;
  const temp = Object.assign(document.createElement("video"), { muted: true, playsInline: true });
  temp.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none";
  document.body.append(temp);
  let failed = null;
  const stop = playLive(temp, base, { onError: error => { failed = error; } });
  try {
    return await Promise.race([
      waitForPicture(temp, 10000),
      new Promise((_, reject) => {
        const check = setInterval(() => { if (failed) { clearInterval(check); reject(failed); } }, 200);
        setTimeout(() => clearInterval(check), 10500);
      }),
    ]);
  } catch (videoError) {
    try { return await frameJpeg(base); } catch { throw videoError; }
  } finally {
    stop();
    temp.remove();
  }
}
