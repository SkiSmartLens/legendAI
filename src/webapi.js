// New Horizon Coder: spots browser features that don't exist (made-up web APIs).
// A small local model sometimes invents a method, like ctx.createBlendNode(gradient) on a canvas, and
// then keeps writing it. After each change to an HTML or JavaScript file, coderfix.js runs NHWebApi.scan
// on the file: it finds calls and properties on common browser objects (a 2D canvas context, a canvas
// gradient, document, window, Math, arrays, JSON, console, Object, Number, Web Audio, WebGL) and names
// the ones that don't exist, with the real names closest to them and, for the usual mix-ups, the right
// way to do it. It never blocks a change; it only tells the model.
//
// The lists below are the standard members (WHATWG HTML canvas, DOM, ECMAScript, Web Audio, WebGL 1
// and 2), written by hand and kept short: only objects whose members are a closed list are checked
// strictly. document is checked for methods and for near-misses of its properties; window only for
// near-misses of its functions (pages put their own things on window). Names the page defines itself
// (functions, methods, `ctx.thing = function`, prototype additions) are never reported.
// Loaded before coderfix.js; pure (no DOM), so the jsdom harness tests it on its own.
(() => {
  const words = (s) => s.trim().split(/\s+/).filter(Boolean);
  const set = (...lists) => new Set(lists.flatMap((l) => words(l)));

  const OBJECT_PROTO = "constructor hasOwnProperty isPrototypeOf propertyIsEnumerable toLocaleString toString valueOf __proto__";
  const FUNCTION_PROTO = "apply bind call length name prototype";
  const EVENT_TARGET = "addEventListener removeEventListener dispatchEvent";

  // ---------------- the members ----------------
  const CANVAS_METHODS = "arc arcTo beginPath bezierCurveTo clearRect clip closePath createConicGradient createImageData " +
    "createLinearGradient createPattern createRadialGradient drawFocusIfNeeded drawImage ellipse fill fillRect fillText " +
    "getContextAttributes getImageData getLineDash getTransform isContextLost isPointInPath isPointInStroke lineTo measureText " +
    "moveTo putImageData quadraticCurveTo rect reset resetTransform restore rotate roundRect save scale scrollPathIntoView " +
    "setLineDash setTransform stroke strokeRect strokeText transform translate";
  const CANVAS_PROPS = "canvas direction fillStyle filter font fontKerning fontStretch fontVariantCaps globalAlpha " +
    "globalCompositeOperation imageSmoothingEnabled imageSmoothingQuality lang letterSpacing lineCap lineDashOffset lineJoin " +
    "lineWidth miterLimit shadowBlur shadowColor shadowOffsetX shadowOffsetY strokeStyle textAlign textBaseline textRendering " +
    "wordSpacing webkitImageSmoothingEnabled mozImageSmoothingEnabled msImageSmoothingEnabled " +
    // Old sharp-screen code reads these (undefined today, harmless: `ctx.webkitBackingStorePixelRatio || 1`).
    "backingStorePixelRatio webkitBackingStorePixelRatio mozBackingStorePixelRatio msBackingStorePixelRatio oBackingStorePixelRatio";

  const DOC_METHODS = "adoptNode append appendChild caretPositionFromPoint caretRangeFromPoint cloneNode close compareDocumentPosition " +
    "contains createAttribute createAttributeNS createCDATASection createComment createDocumentFragment createElement createElementNS " +
    "createEvent createExpression createNSResolver createNodeIterator createProcessingInstruction createRange createTextNode " +
    "createTreeWalker elementFromPoint elementsFromPoint evaluate execCommand exitFullscreen exitPictureInPicture exitPointerLock " +
    "getAnimations getBoxQuads getElementById getElementsByClassName getElementsByName getElementsByTagName getElementsByTagNameNS " +
    "getRootNode getSelection hasChildNodes hasFocus hasStorageAccess hasUnpartitionedCookieAccess importNode insertBefore " +
    "isDefaultNamespace isEqualNode isSameNode lookupNamespaceURI lookupPrefix moveBefore normalize open prepend queryCommandEnabled " +
    "queryCommandIndeterm queryCommandState queryCommandSupported queryCommandValue querySelector querySelectorAll releaseCapture " +
    "removeChild replaceChild replaceChildren requestStorageAccess requestStorageAccessFor startViewTransition write writeln " +
    "webkitExitFullscreen webkitCancelFullScreen mozCancelFullScreen msExitFullscreen " + EVENT_TARGET;
  const DOC_PROPS = "URL activeElement adoptedStyleSheets alinkColor all anchors applets baseURI bgColor body characterSet charset " +
    "childElementCount childNodes children compatMode contentType cookie currentScript defaultView designMode dir doctype " +
    "documentElement documentURI domain embeds fgColor firstChild firstElementChild fonts forms fragmentDirective fullscreen " +
    "fullscreenElement fullscreenEnabled head hidden images implementation inputEncoding isConnected lastChild lastElementChild " +
    "lastModified linkColor links location nextSibling nodeName nodeType nodeValue ownerDocument parentElement parentNode " +
    "pictureInPictureElement pictureInPictureEnabled plugins pointerLockElement previousSibling prerendering readyState referrer " +
    "rootElement scripts scrollingElement styleSheets textContent timeline title visibilityState vlinkColor webkitHidden " +
    "webkitVisibilityState webkitFullscreenElement webkitFullscreenEnabled webkitIsFullScreen mozFullScreenElement msFullscreenElement " +
    "xmlEncoding xmlStandalone xmlVersion";
  const WIN_METHODS = "alert atob blur btoa cancelAnimationFrame cancelIdleCallback captureEvents clearInterval clearTimeout close " +
    "confirm createImageBitmap fetch find focus getComputedStyle getScreenDetails getSelection matchMedia moveBy moveTo open " +
    "postMessage print prompt queryLocalFonts queueMicrotask releaseEvents reportError requestAnimationFrame requestIdleCallback " +
    "resizeBy resizeTo scroll scrollBy scrollTo setInterval setTimeout showDirectoryPicker showOpenFilePicker showSaveFilePicker " +
    "stop structuredClone webkitRequestAnimationFrame mozRequestAnimationFrame webkitCancelAnimationFrame " + EVENT_TARGET;

  const MATH = "E LN10 LN2 LOG10E LOG2E PI SQRT1_2 SQRT2 abs acos acosh asin asinh atan atan2 atanh cbrt ceil clz32 cos cosh exp " +
    "expm1 f16round floor fround hypot imul log log10 log1p log2 max min pow random round sign sin sinh sqrt sumPrecise tan tanh trunc";
  const MATH_CONSTS = set("E LN10 LN2 LOG10E LOG2E PI SQRT1_2 SQRT2");
  const ARRAY_STATIC = "from fromAsync isArray of";
  const ARRAY_METHODS = "at concat copyWithin entries every fill filter find findIndex findLast findLastIndex flat flatMap forEach " +
    "includes indexOf join keys lastIndexOf map pop push reduce reduceRight reverse shift slice some sort splice toLocaleString " +
    "toReversed toSorted toSpliced toString unshift values with";
  const JSON_M = "parse stringify rawJSON isRawJSON";
  const CONSOLE = "assert clear context count countReset debug dir dirxml error group groupCollapsed groupEnd info log profile " +
    "profileEnd table time timeEnd timeLog timeStamp trace warn";
  const OBJECT_STATIC = "assign create defineProperties defineProperty entries freeze fromEntries getOwnPropertyDescriptor " +
    "getOwnPropertyDescriptors getOwnPropertyNames getOwnPropertySymbols getPrototypeOf groupBy hasOwn is isExtensible isFrozen " +
    "isSealed keys preventExtensions seal setPrototypeOf values";
  const NUMBER_STATIC = "EPSILON MAX_SAFE_INTEGER MAX_VALUE MIN_SAFE_INTEGER MIN_VALUE NaN NEGATIVE_INFINITY POSITIVE_INFINITY " +
    "isFinite isInteger isNaN isSafeInteger parseFloat parseInt";

  const AUDIO_METHODS = "close createAnalyser createBiquadFilter createBuffer createBufferSource createChannelMerger " +
    "createChannelSplitter createConstantSource createConvolver createDelay createDynamicsCompressor createGain createIIRFilter " +
    "createMediaElementSource createMediaStreamDestination createMediaStreamSource createMediaStreamTrackSource createOscillator " +
    "createPanner createPeriodicWave createScriptProcessor createStereoPanner createWaveShaper decodeAudioData getOutputTimestamp " +
    "resume setSinkId suspend " + EVENT_TARGET;
  const AUDIO_PROPS = "audioWorklet baseLatency currentTime destination listener onsinkchange onstatechange outputLatency " +
    "renderCapacity sampleRate sinkId state";
  const NODE_METHODS = "connect disconnect " + EVENT_TARGET;
  const NODE_PROPS = "channelCount channelCountMode channelInterpretation context numberOfInputs numberOfOutputs";
  const NODES = {
    __proto__: null,
    oscillator: ["start stop setPeriodicWave", "frequency detune type onended"],
    gain: ["", "gain"],
    filter: ["getFrequencyResponse", "frequency detune Q gain type"],
    source: ["start stop", "buffer playbackRate detune loop loopStart loopEnd onended"],
    analyser: ["getByteFrequencyData getByteTimeDomainData getFloatFrequencyData getFloatTimeDomainData", "fftSize frequencyBinCount maxDecibels minDecibels smoothingTimeConstant"],
    panner: ["", "pan"],
    delay: ["", "delayTime"],
  };
  const PARAM_METHODS = "cancelAndHoldAtTime cancelScheduledValues exponentialRampToValueAtTime linearRampToValueAtTime " +
    "setTargetAtTime setValueAtTime setValueCurveAtTime";
  const PARAM_PROPS = "automationRate defaultValue maxValue minValue value";
  const PARAM_NAMES = { __proto__: null, oscillator: "frequency detune", gain: "gain", filter: "frequency detune Q gain", source: "playbackRate detune", panner: "pan", delay: "delayTime" };

  const GL_METHODS = "activeTexture attachShader bindAttribLocation bindBuffer bindFramebuffer bindRenderbuffer bindTexture blendColor " +
    "blendEquation blendEquationSeparate blendFunc blendFuncSeparate bufferData bufferSubData checkFramebufferStatus clear clearColor " +
    "clearDepth clearStencil colorMask compileShader compressedTexImage2D compressedTexSubImage2D copyTexImage2D copyTexSubImage2D " +
    "createBuffer createFramebuffer createProgram createRenderbuffer createShader createTexture cullFace deleteBuffer " +
    "deleteFramebuffer deleteProgram deleteRenderbuffer deleteShader deleteTexture depthFunc depthMask depthRange detachShader " +
    "disable disableVertexAttribArray drawArrays drawElements enable enableVertexAttribArray finish flush framebufferRenderbuffer " +
    "framebufferTexture2D frontFace generateMipmap getActiveAttrib getActiveUniform getAttachedShaders getAttribLocation " +
    "getBufferParameter getContextAttributes getError getExtension getFramebufferAttachmentParameter getParameter getProgramInfoLog " +
    "getProgramParameter getRenderbufferParameter getShaderInfoLog getShaderParameter getShaderPrecisionFormat getShaderSource " +
    "getSupportedExtensions getTexParameter getUniform getUniformLocation getVertexAttrib getVertexAttribOffset hint isBuffer " +
    "isContextLost isEnabled isFramebuffer isProgram isRenderbuffer isShader isTexture lineWidth linkProgram makeXRCompatible " +
    "pixelStorei polygonOffset readPixels renderbufferStorage sampleCoverage scissor shaderSource stencilFunc stencilFuncSeparate " +
    "stencilMask stencilMaskSeparate stencilOp stencilOpSeparate texImage2D texParameterf texParameteri texSubImage2D uniform1f " +
    "uniform1fv uniform1i uniform1iv uniform2f uniform2fv uniform2i uniform2iv uniform3f uniform3fv uniform3i uniform3iv uniform4f " +
    "uniform4fv uniform4i uniform4iv uniformMatrix2fv uniformMatrix3fv uniformMatrix4fv useProgram validateProgram vertexAttrib1f " +
    "vertexAttrib1fv vertexAttrib2f vertexAttrib2fv vertexAttrib3f vertexAttrib3fv vertexAttrib4f vertexAttrib4fv vertexAttribPointer " +
    "viewport " +
    // WebGL 2
    "beginQuery beginTransformFeedback bindBufferBase bindBufferRange bindSampler bindTransformFeedback bindVertexArray " +
    "blitFramebuffer clearBufferfi clearBufferfv clearBufferiv clearBufferuiv clientWaitSync compressedTexImage3D " +
    "compressedTexSubImage3D copyBufferSubData copyTexSubImage3D createQuery createSampler createTransformFeedback createVertexArray " +
    "deleteQuery deleteSampler deleteSync deleteTransformFeedback deleteVertexArray drawArraysInstanced drawBuffers " +
    "drawElementsInstanced drawRangeElements endQuery endTransformFeedback fenceSync framebufferTextureLayer getActiveUniformBlockName " +
    "getActiveUniformBlockParameter getActiveUniforms getBufferSubData getFragDataLocation getIndexedParameter " +
    "getInternalformatParameter getQuery getQueryParameter getSamplerParameter getSyncParameter getTransformFeedbackVarying " +
    "getUniformBlockIndex getUniformIndices invalidateFramebuffer invalidateSubFramebuffer isQuery isSampler isSync " +
    "isTransformFeedback isVertexArray pauseTransformFeedback readBuffer renderbufferStorageMultisample resumeTransformFeedback " +
    "samplerParameterf samplerParameteri texImage3D texStorage2D texStorage3D texSubImage3D transformFeedbackVaryings uniform1ui " +
    "uniform1uiv uniform2ui uniform2uiv uniform3ui uniform3uiv uniform4ui uniform4uiv uniformBlockBinding uniformMatrix2x3fv " +
    "uniformMatrix2x4fv uniformMatrix3x2fv uniformMatrix3x4fv uniformMatrix4x2fv uniformMatrix4x3fv vertexAttribDivisor " +
    "vertexAttribI4i vertexAttribI4iv vertexAttribI4ui vertexAttribI4uiv vertexAttribIPointer waitSync";
  const GL_PROPS = "canvas drawingBufferColorSpace drawingBufferFormat drawingBufferHeight drawingBufferWidth unpackColorSpace";

  /**
   * One kind of object: its methods and properties, the words used in messages, and how strict to be.
   * strict: any unknown name is reported. "calls": unknown methods are reported, unknown properties
   * only when they are one or two letters away from a real one. "near": only near-misses of functions.
   */
  const KINDS = Object.create(null);
  const kind = (id, label, methods, props, strict = "all", extra = "") => {
    KINDS[id] = { id, label, methods: set(methods, extra), props: set(props), strict };
  };
  kind("canvas", "canvas", CANVAS_METHODS, CANVAS_PROPS, "all", OBJECT_PROTO);
  kind("gradient", "canvas gradient", "addColorStop", "", "all", OBJECT_PROTO);
  kind("document", "document", DOC_METHODS, DOC_PROPS, "calls", OBJECT_PROTO);
  kind("window", "window", WIN_METHODS, "", "near", OBJECT_PROTO);
  kind("Math", "Math", MATH, "", "all", OBJECT_PROTO);
  kind("Array", "Array", ARRAY_STATIC, "", "all", OBJECT_PROTO + " " + FUNCTION_PROTO);
  kind("array", "array", ARRAY_METHODS, "length", "all", OBJECT_PROTO);
  kind("JSON", "JSON", JSON_M, "", "all", OBJECT_PROTO);
  kind("console", "console", CONSOLE, "", "all", OBJECT_PROTO);
  kind("Object", "Object", OBJECT_STATIC, "", "all", OBJECT_PROTO + " " + FUNCTION_PROTO);
  kind("Number", "Number", NUMBER_STATIC, "", "all", OBJECT_PROTO + " " + FUNCTION_PROTO);
  kind("audio", "AudioContext", AUDIO_METHODS, AUDIO_PROPS, "all", OBJECT_PROTO);
  for (const [id, [m, p]] of Object.entries(NODES)) {
    const names = { oscillator: "OscillatorNode", gain: "GainNode", filter: "BiquadFilterNode", source: "AudioBufferSourceNode", analyser: "AnalyserNode", panner: "StereoPannerNode", delay: "DelayNode" };
    kind(id, names[id], NODE_METHODS + " " + m, NODE_PROPS + " " + p, "all", OBJECT_PROTO);
  }
  kind("param", "AudioParam", PARAM_METHODS, PARAM_PROPS, "all", OBJECT_PROTO);
  kind("gl", "WebGL", GL_METHODS, GL_PROPS, "all", OBJECT_PROTO);
  for (const k of ["Math", "Number"]) for (const c of (k === "Math" ? MATH_CONSTS : set("EPSILON MAX_SAFE_INTEGER MAX_VALUE MIN_SAFE_INTEGER MIN_VALUE NaN NEGATIVE_INFINITY POSITIVE_INFINITY"))) {
    KINDS[k].methods.delete(c);
    KINDS[k].props.add(c);
  }
  // Global objects, by the name they are reached with.
  const GLOBALS = { __proto__: null, Math: "Math", document: "document", window: "window", Array: "Array", JSON: "JSON", console: "console", Object: "Object", Number: "Number" };

  // ---------------- the right way, for the usual mix-ups ----------------
  // [kind ids, pattern on the made-up name, what to say]
  const HINTS = [
    ["canvas", /blend|composit|mix|multiply|screen|overlay|lighten|darken/i, "Blending is ctx.globalCompositeOperation = 'multiply' (or 'screen', 'lighter', 'overlay')."],
    ["canvas", /^(width|height)$/, "The size is on the canvas element: ctx.canvas.width and ctx.canvas.height."],
    ["canvas", /alpha|opacity|transparen/i, "Transparency is ctx.globalAlpha = 0.5 (0 to 1)."],
    ["canvas", /colou?r/i, "Colors are properties: ctx.fillStyle = 'red' and ctx.strokeStyle = 'red'."],
    ["canvas", /circle|oval|dot/i, "A circle is ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();"],
    ["canvas", /gradient/i, "Gradients: const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, 'red'); g.addColorStop(1, 'blue'); ctx.fillStyle = g;"],
    ["canvas", /blur|glow/i, "Blur is ctx.filter = 'blur(4px)'. A glow is ctx.shadowBlur = 10 with ctx.shadowColor = 'yellow'."],
    ["canvas", /shadow/i, "Shadows are properties: ctx.shadowColor, ctx.shadowBlur, ctx.shadowOffsetX, ctx.shadowOffsetY."],
    ["canvas", /^(set)?(line)?(width|thickness|size)$|strokewidth|linesize/i, "Line width is ctx.lineWidth = 3."],
    ["canvas", /font|textsize/i, "Text style is ctx.font = 'bold 20px sans-serif'."],
    ["canvas", /text|write|print|label/i, "Text is ctx.fillText('Hi', x, y) (or ctx.strokeText)."],
    ["canvas", /clear|erase|wipe|empty/i, "Clearing is ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)."],
    ["canvas", /line/i, "A line is ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();"],
    ["canvas", /round/i, "A rounded rectangle is ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();"],
    ["canvas", /rect|square|box/i, "Rectangles are ctx.fillRect(x, y, w, h), ctx.strokeRect(x, y, w, h) or ctx.rect inside a path."],
    ["canvas", /polygon|triangle|star|shape|path|poly/i, "Shapes are ctx.beginPath(), ctx.moveTo for the first corner, ctx.lineTo for each other corner, ctx.closePath(), then ctx.fill() or ctx.stroke()."],
    ["canvas", /image|sprite|picture|bitmap/i, "Pictures are ctx.drawImage(img, x, y, w, h)."],
    ["canvas", /rotat|angle/i, "Rotation is ctx.rotate(radians), between ctx.save() and ctx.restore()."],
    ["canvas", /noise|grain|pixel/i, "Pixels are ctx.getImageData(x, y, w, h), change its .data, then ctx.putImageData(img, x, y)."],
    ["canvas", /curve|bezier|spline/i, "Curves are ctx.quadraticCurveTo(cx, cy, x, y) and ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x, y)."],
    ["canvas", /dash/i, "Dashed lines are ctx.setLineDash([6, 4])."],
    ["gradient", /colou?r|stop/i, "Gradient colors are gradient.addColorStop(offset from 0 to 1, color)."],
    ["Math", /clamp|constrain|limit/i, "There is no Math.clamp: use Math.min(Math.max(x, low), high)."],
    ["Math", /lerp|mix|interp/i, "There is no Math.lerp: use a + (b - a) * t."],
    ["Math", /rand/i, "Random whole numbers: Math.floor(Math.random() * n), or low + Math.random() * (high - low)."],
    ["Math", /dist|length|magnitude/i, "Distance is Math.hypot(x2 - x1, y2 - y1)."],
    ["Math", /rad/i, "Degrees to radians: degrees * Math.PI / 180."],
    ["Math", /deg/i, "Radians to degrees: radians * 180 / Math.PI."],
    ["Math", /tau|pi2|two_?pi/i, "A full turn is Math.PI * 2."],
    ["Math", /avg|average|mean|sum/i, "Use arr.reduce((a, b) => a + b, 0) for a sum (divide by arr.length for the average)."],
    ["Math", /map|remap|scale/i, "There is no Math.map: use outLow + (x - inLow) * (outHigh - outLow) / (inHigh - inLow)."],
    ["array", /remove|delete|erase/i, "Remove items with arr.splice(index, 1), or arr = arr.filter((x) => x !== item)."],
    ["array", /contains|has|exists/i, "Use arr.includes(x)."],
    ["array", /^(first|last)$/i, "Use arr[0] and arr.at(-1)."],
    ["array", /sum|total/i, "A sum is arr.reduce((a, b) => a + b, 0)."],
    ["array", /^(max|min)$/i, "Use Math.max(...arr) and Math.min(...arr)."],
    ["array", /clear|empty|reset/i, "Empty it with arr.length = 0."],
    ["array", /insert|add|append/i, "Add with arr.push(x), or arr.splice(index, 0, x) to insert."],
    ["array", /^(size|count|len)$/i, "The count is arr.length."],
    ["array", /flatten/i, "Use arr.flat()."],
    ["array", /unique|distinct|dedupe/i, "Use [...new Set(arr)]."],
    ["array", /shuffle|random|sample|pick|choice/i, "Pick one with arr[Math.floor(Math.random() * arr.length)]."],
    ["Array", /range/i, "A range is Array.from({ length: n }, (_, i) => i)."],
    ["document", /class/i, "Use document.getElementsByClassName('name') (a list) or document.querySelector('.name')."],
    ["document", /tag/i, "Use document.getElementsByTagName('div') or document.querySelector('div')."],
    ["document", /byid|^getelement$|^get$/i, "Use document.getElementById('id') or document.querySelector('#id')."],
    ["document", /^create(?!Element)/i, "Make elements with document.createElement('div')."],
    ["document", /listen|^on$|^bind$/i, "Use document.addEventListener('click', handler)."],
    ["document", /ready|loaded/i, "Use document.addEventListener('DOMContentLoaded', start)."],
    ["document", /find|select|query/i, "Use document.querySelector('selector') or document.querySelectorAll('selector')."],
    ["window", /anim|frame/i, "Use requestAnimationFrame(loop)."],
    ["window", /timer|delay|wait|sleep/i, "Use setTimeout(fn, ms), or await new Promise((r) => setTimeout(r, ms))."],
    ["window", /listen|^on$/i, "Use window.addEventListener('resize', handler)."],
    ["audio", /reverb/i, "There is no reverb node: use ctx.createConvolver() with an impulse buffer."],
    ["audio", /noise/i, "There is no noise node: fill a buffer from ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate) with Math.random() * 2 - 1 and play it with ctx.createBufferSource()."],
    ["audio", /volume|gainnode|amp/i, "Volume is a GainNode: const g = ctx.createGain(); g.gain.value = 0.5;"],
    ["audio", /oscillatornode|tone|beep|sound|note|synth/i, "A tone is const o = ctx.createOscillator(); o.frequency.value = 440; o.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.2);"],
    ["audio", /filter/i, "Filters are ctx.createBiquadFilter() (type 'lowpass', 'highpass' and others)."],
    ["audio", /distort/i, "Distortion is ctx.createWaveShaper() with a curve."],
    ["audio", /compress/i, "Use ctx.createDynamicsCompressor()."],
    ["audio", /echo/i, "Echo is ctx.createDelay() fed back through a GainNode."],
    ["audio", /^(play|start|unlock)$/i, "An AudioContext starts with ctx.resume() after a click or key press; play sounds with nodes and their start()."],
    ["audio", /time|now/i, "The clock is ctx.currentTime (seconds)."],
    ["oscillator source", /^play$/i, "Use start() (and stop(time) to end it)."],
    ["oscillator source", /pause|end/i, "Use stop(); a node can't start again after it stops, so make a new one."],
    ["oscillator", /freq|pitch/i, "Set the pitch with osc.frequency.value = 440, or osc.frequency.setValueAtTime(440, ctx.currentTime)."],
    ["oscillator", /type|wave/i, "Set the wave with osc.type = 'sine' (or 'square', 'sawtooth', 'triangle')."],
    ["oscillator source filter", /vol|gain|amp/i, "Volume is a GainNode between this node and the speakers: node.connect(gainNode); gainNode.gain.value = 0.5."],
    ["gain", /vol|gain|level|value/i, "Set the volume with gainNode.gain.value = 0.5, or gainNode.gain.setValueAtTime(0.5, ctx.currentTime)."],
    ["param", /^(set|setValue)$/i, "Use param.value = x, or param.setValueAtTime(x, ctx.currentTime)."],
    ["param", /ramp|fade|slide/i, "Use linearRampToValueAtTime(value, time) or exponentialRampToValueAtTime(value, time) (not to 0)."],
    ["gl", /clear/i, "Clear with gl.clearColor(r, g, b, a) and then gl.clear(gl.COLOR_BUFFER_BIT)."],
    ["gl", /uniform/i, "Uniforms: const loc = gl.getUniformLocation(program, 'name'); gl.uniform1f(loc, value) (2f, 3f, 4f, Matrix4fv and so on)."],
    ["gl", /draw/i, "Drawing is gl.drawArrays(gl.TRIANGLES, 0, count) or gl.drawElements(...)."],
    ["console", /print|write|output|show/i, "Use console.log(...)."],
    ["JSON", /decode|load|read|from/i, "Use JSON.parse(text)."],
    ["JSON", /encode|dump|stringfy|serialize|write|to/i, "Use JSON.stringify(value)."],
    ["Object", /each|map|loop|iterate/i, "Use Object.entries(obj).forEach(([key, value]) => ...)."],
    ["Object", /length|size|count/i, "Use Object.keys(obj).length."],
    ["Object", /clone|copy/i, "Use structuredClone(obj), or { ...obj } for a shallow copy."],
    ["Object", /merge|extend/i, "Use Object.assign(target, source) or { ...a, ...b }."],
    ["Number", /clamp/i, "Use Math.min(Math.max(x, low), high)."],
    ["Number", /random/i, "Use Math.random()."],
    ["Number", /parse|from/i, "Use Number(text) or parseFloat(text)."],
  ].map(([ids, re, text]) => ({ ids: ids.split(" "), re, text }));

  function hintFor(kindId, name) {
    for (const h of HINTS) if (h.ids.includes(kindId) && h.re.test(name)) return h.text;
    return "";
  }

  // ---------------- near names ----------------
  const camel = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_$]+/g, " ").toLowerCase().split(/\s+/).filter(Boolean);
  function lev(a, b) {
    a = a.toLowerCase(); b = b.toLowerCase();
    if (Math.abs(a.length - b.length) > 6) return 99;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  /** The real names closest to a made-up one (methods first for a call, properties first otherwise). */
  function near(k, name, call, max = 3) {
    const want = camel(name);
    const pool = [...(call ? k.methods : k.props), ...(call ? k.props : k.methods)].filter((m) => !/^(constructor|hasOwnProperty|isPrototypeOf|propertyIsEnumerable|toLocaleString|toString|valueOf|__proto__|apply|bind|call|length|name|prototype)$/.test(m) || name.toLowerCase().includes(m.toLowerCase()));
    const scored = pool.map((m, order) => {
      const mw = camel(m);
      const shared = want.filter((w) => mw.includes(w) || mw.some((x) => x.length > 3 && w.length > 3 && (x.startsWith(w) || w.startsWith(x)))).length;
      const d = lev(name, m);
      let score = shared * 2 + (d <= 2 ? 3 : d <= 4 ? 1 : 0);
      if (m.toLowerCase().startsWith(name.slice(0, 4).toLowerCase())) score += 1;
      if (m.toLowerCase().includes(name.toLowerCase()) || name.toLowerCase().includes(m.toLowerCase())) score += 2;
      return { m, score, d, order };
    }).filter((x) => x.score >= 2);
    scored.sort((a, b) => b.score - a.score || a.d - b.d || a.order - b.order);
    return scored.slice(0, max).map((x) => x.m);
  }

  // ---------------- reading the code ----------------
  const KEYWORDS_BEFORE_REGEX = new Set(["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "instanceof", "yield", "await"]);
  const PUNCT = ["...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "**", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>"];

  /**
   * A small JavaScript tokenizer: identifiers, strings (template literals with their ${} code read
   * too), numbers, regular expressions and punctuation, each with its line (from `line0`). Comments are
   * skipped. Good enough to find `object.member` safely; not a parser.
   */
  function tokens(src, line0 = 1) {
    const out = [];
    let i = 0, line = line0;
    const n = src.length;
    const tpl = []; // brace depth at each open ${ in a template
    let depth = 0;
    const last = () => out[out.length - 1];
    const regexOk = () => {
      const t = last();
      if (!t) return true;
      if (t.t === "id") return KEYWORDS_BEFORE_REGEX.has(t.v);
      if (t.t === "p") return !(t.v === ")" || t.v === "]" || t.v === "}" || t.v === "++" || t.v === "--");
      return false;
    };
    const readTemplate = () => { // at the character after ` (or after the } that closes a ${)
      const start = line;
      let s = "";
      while (i < n) {
        const c = src[i];
        if (c === "\\") { s += src.slice(i, i + 2); if (src[i + 1] === "\n") line++; i += 2; continue; }
        if (c === "`") { i++; out.push({ t: "str", v: s, line: start }); return; }
        if (c === "$" && src[i + 1] === "{") { i += 2; out.push({ t: "str", v: s, line: start }); tpl.push(depth); depth++; out.push({ t: "p", v: "(", line }); return; }
        if (c === "\n") line++;
        s += c;
        i++;
      }
    };
    while (i < n) {
      const c = src[i];
      if (c === "\n") { line++; i++; continue; }
      if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v" || c === " " || c === "﻿") { i++; continue; }
      if (c === "/" && src[i + 1] === "/") { while (i < n && src[i] !== "\n") i++; continue; }
      if (c === "/" && src[i + 1] === "*") {
        const e = src.indexOf("*/", i + 2);
        const end = e < 0 ? n : e + 2;
        for (let k = i; k < end; k++) if (src[k] === "\n") line++;
        i = end;
        continue;
      }
      if (/[A-Za-z_$À-￿]/.test(c)) {
        let j = i + 1;
        while (j < n && /[\w$À-￿]/.test(src[j])) j++;
        out.push({ t: "id", v: src.slice(i, j), line, at: i });
        i = j;
        continue;
      }
      if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
        let j = i + 1;
        while (j < n && /[\w.]/.test(src[j])) j++;
        out.push({ t: "num", v: src.slice(i, j), line });
        i = j;
        continue;
      }
      if (c === "'" || c === '"') {
        let j = i + 1, s = "";
        while (j < n && src[j] !== c && src[j] !== "\n") { if (src[j] === "\\") { s += src[j + 1] || ""; j += 2; } else s += src[j++]; }
        out.push({ t: "str", v: s, line });
        i = j + 1;
        continue;
      }
      if (c === "`") { i++; readTemplate(); continue; }
      if (c === "/" && regexOk()) {
        let j = i + 1, cls = false;
        while (j < n && src[j] !== "\n") {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === "[") cls = true;
          else if (src[j] === "]") cls = false;
          else if (src[j] === "/" && !cls) break;
          j++;
        }
        j++;
        while (j < n && /[a-z]/i.test(src[j])) j++;
        out.push({ t: "re", v: src.slice(i, j), line });
        i = j;
        continue;
      }
      if (c === "{") depth++;
      if (c === "}") {
        if (tpl.length && tpl[tpl.length - 1] === depth - 1) { tpl.pop(); depth--; out.push({ t: "p", v: ")", line }); i++; readTemplate(); continue; }
        depth--;
      }
      const p = PUNCT.find((x) => src.startsWith(x, i)) || c;
      out.push({ t: "p", v: p === "?." ? "." : p, line, at: i });
      i += p.length;
    }
    return out;
  }

  /** The script parts of an HTML file, each with the line it starts on; module and JSX scripts left out. */
  function htmlScripts(html) {
    const out = [];
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
    let m;
    while ((m = re.exec(html))) {
      const attrs = m[1];
      const type = (/\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs) || [])[1] || "";
      if (/\bsrc\s*=/i.test(attrs) || !m[2].trim()) continue;
      if (type && !/^(text|application)\/(java|ecma)script$|^module$/i.test(type)) continue;
      const before = html.slice(0, m.index + m[0].indexOf(">") + 1);
      out.push({ code: m[2], line: before.split("\n").length });
    }
    return out;
  }

  /** Find the token after the matching close of the bracket at `i`. */
  function closeOf(toks, i) {
    const open = toks[i].v, close = open === "(" ? ")" : open === "[" ? "]" : "}";
    let d = 0;
    for (let j = i; j < toks.length; j++) {
      if (toks[j].t !== "p") continue;
      if (toks[j].v === open) d++;
      else if (toks[j].v === close && --d === 0) return j;
    }
    return toks.length - 1;
  }

  const CREATE_NODE = { __proto__: null, createOscillator: "oscillator", createGain: "gain", createBiquadFilter: "filter", createBufferSource: "source", createAnalyser: "analyser", createStereoPanner: "panner", createDelay: "delay", createLinearGradient: "gradient", createRadialGradient: "gradient", createConicGradient: "gradient" };

  /** What a right-hand side makes: a kind id, "other" (surely not one of ours), or null (can't tell). */
  function rhsKind(toks, i) {
    const t = toks[i];
    if (!t) return null;
    const end = Math.min(toks.length, i + 24);
    // canvas.getContext("2d") (also through a chain: this.canvas.getContext)
    for (let j = i; j < end - 3; j++) {
      const a = toks[j];
      if (a.t === "p" && (a.v === ";" || a.v === ",")) break;
      if (a.t === "id" && a.v === "getContext" && toks[j + 1]?.v === "(" && toks[j + 2]?.t === "str") {
        const s = toks[j + 2].v.toLowerCase();
        return s === "2d" ? "canvas" : /webgl/.test(s) ? "gl" : "other";
      }
    }
    if (t.t === "id" && t.v === "new") {
      for (let j = i + 1; j < Math.min(end, i + 10); j++) {
        if (toks[j].t === "id" && /^(webkit)?(Offline)?AudioContext$/.test(toks[j].v)) return "audio";
        if (toks[j].t === "id" && toks[j].v === "Array") return "array";
        if (j > i + 1 && toks[j].t === "p" && toks[j].v === "(" && toks[j - 1]?.t === "id") break;
      }
      return "other";
    }
    if (t.t === "p" && t.v === "[") {
      // [1, 2, 3] on its own; [...a].reverse().find(...) is whatever the chain gives.
      const after = toks[closeOf(toks, i) + 1];
      return !after || [";", ",", ")", "}"].includes(after.v) || (after.t === "id" && after.line > toks[closeOf(toks, i)].line) ? "array" : "call";
    }
    if (t.t === "id" && t.v === "Array" && toks[i + 1]?.v === "." && ["from", "of"].includes(toks[i + 2]?.v)) return "array";
    if (t.t === "id" && t.v === "Array" && toks[i + 1]?.v === "(") return "array";
    // x.createOscillator(), ctx.createLinearGradient(...): a plain chain that ends in the call.
    if (t.t === "id") {
      let j = i;
      while (toks[j]?.t === "id" && toks[j + 1]?.v === "." && toks[j + 2]?.t === "id") j += 2;
      if (toks[j + 1]?.v === "(" && CREATE_NODE[toks[j].v] && j > i) {
        const after = toks[closeOf(toks, j + 1) + 1];
        if (!after || after.v !== ".") return CREATE_NODE[toks[j].v];
      }
    }
    if (t.t === "str" || t.t === "num" || (t.t === "p" && t.v === "{")) return "other";
    // Anything else that ends in a call (setupCanvas(), list.filter(...)): can't tell, but it doesn't
    // agree with a kind given elsewhere either.
    if (t.t === "id" && toks.slice(i, end).some((x) => x.v === "(")) return "call";
    return null;
  }

  /**
   * Look through one file's code. Returns findings:
   * [{ line, kind, object, member, call, assign, problem, near: [...], hint, code }]
   * opts.canvas2d: the page uses a 2D canvas (so ctx-like names are canvas contexts).
   * opts.html: the text is an HTML file (its scripts are read, with their real line numbers).
   */
  function scan(text, opts = {}) {
    text = String(text || "");
    const parts = opts.html ? htmlScripts(text) : [{ code: text, line: 1 }];
    const toks = [];
    for (const p of parts) {
      toks.push(...tokens(p.code, p.line));
      toks.push({ t: "p", v: ";", line: 0 });
    }
    const lines = text.split("\n");
    const lineText = (l) => (lines[l - 1] || "").trim();

    // Names the code defines itself: never reported.
    const defined = new Set();
    const bare = new Set(); // names used on their own (globals the page may also reach as window.name)
    const types = new Map(); // name -> kind id, or "?" when it is given two different kinds
    const note = (name, k) => {
      if (!k) return;
      const was = types.get(name);
      types.set(name, was && was !== k ? "?" : k);
    };
    let has2d = !!opts.canvas2d, own2d = false, hasGl = false, hasAudio = false, nodeish = false;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.t === "id" && t.v === "getContext" && toks[i + 2]?.t === "str") {
        const s = toks[i + 2].v.toLowerCase();
        if (s === "2d") has2d = own2d = true; else if (/webgl/.test(s)) hasGl = true;
      }
      if (t.t === "id" && /^(webkit)?(Offline)?AudioContext$/.test(t.v)) hasAudio = true;
      if (t.t === "id" && (t.v === "require" || t.v === "exports") && toks[i - 1]?.v !== ".") nodeish = true;
      if (t.t !== "id") continue;
      const prev = toks[i - 1], next = toks[i + 1];
      if (prev?.v !== ".") bare.add(t.v);
      // window.name = ..., document.name = ...: the page's own
      if (prev?.v === "." && next?.v === "=" && /^(window|document|self|globalThis)$/.test(toks[i - 2]?.v || "")) defined.add(t.v);
      // function name(, class Name, name: function, name(...) { (a method)
      if (prev?.t === "id" && (prev.v === "function" || prev.v === "class")) defined.add(t.v);
      if (next?.v === ":" && (toks[i + 2]?.v === "function" || toks[i + 2]?.v === "async" || toks[i + 3]?.v === "=>")) defined.add(t.v);
      if (next?.v === "(" && prev?.v !== "." && !/^(if|for|while|switch|catch|function|return|typeof|new|await|with)$/.test(t.v)) {
        const c = closeOf(toks, i + 1);
        if (toks[c + 1]?.v === "{" && (!prev || ["{", "}", ";", ",", "static", "async", "get", "set", "*"].includes(prev.v))) defined.add(t.v);
      }
      // x.name = function / arrow / another function, and Something.prototype.name = ...
      if (prev?.v === "." && next?.v === "=" ) {
        const r = toks[i + 2];
        const fnLike = r && (r.v === "function" || r.v === "async" || (r.v === "(" && toks[closeOf(toks, i + 2) + 1]?.v === "=>") || (r.t === "id" && toks[i + 3]?.v === "=>"));
        if (fnLike || toks[i - 2]?.v === "prototype") defined.add(t.v);
      }
      // const name = ..., name = ..., this.name = ...
      if (next?.v === "=" && prev?.v !== ".") note(t.v, rhsKind(toks, i + 2));
      // this.ctx = canvas.getContext("2d"), game.audio = new AudioContext(): only the kinds a name can't
      // get by chance (an object's property called "list" says nothing about other lists).
      else if (next?.v === "=" && prev?.v === "." && toks[i - 2]?.t === "id") {
        const k = rhsKind(toks, i + 2);
        if (["canvas", "gl", "audio"].includes(k)) note(t.v, k);
      }
    }
    const kindOf = (name) => {
      const k = types.get(name);
      if (k === "?" || k === "other") return null;
      if (k && k !== "call") return k;
      // The usual names, or a name ending in Ctx/Context whose value isn't some other call (React's createContext)
      if (has2d && (/^(ctx|context|c2d|ctx2d|g2d|gfx|canvasCtx|canvasContext)$/.test(name) || (own2d && k !== "call" && /.(Ctx|Context)$/.test(name))) && !/audio|sound|sfx|music/i.test(name)) return "canvas";
      if (hasAudio && /^(audioCtx|audioContext|actx|audioCtxRef|soundCtx|sfxCtx|ac)$/.test(name)) return "audio";
      if (hasGl && /^(gl|gl2|webgl)$/.test(name)) return "gl";
      return null;
    };
    // A ctx-like name used with two or more real canvas members is a canvas context even when this file
    // doesn't call getContext (it is passed in from another file), unless the file looks like Node code.
    if (!has2d && !nodeish) {
      const used = new Map();
      for (let i = 1; i < toks.length - 1; i++) {
        const o = toks[i - 1], m = toks[i + 1];
        if (toks[i].v === "." && o.t === "id" && m?.t === "id" && /^(ctx|context|c2d|ctx2d|g2d)$|.Ctx$/.test(o.v) && KINDS.canvas.methods.has(m.v) && !/^(save|restore|reset|scale|fill|clip|transform|rect)$/.test(m.v)) {
          (used.get(o.v) || used.set(o.v, new Set()).get(o.v)).add(m.v);
        }
        if (toks[i].v === "." && o.t === "id" && /^(ctx|context)$/.test(o.v) && m?.t === "id" && /^(body|request|response|params|query|status|state|throw|set|redirect|req|res|reply)$/.test(m.v)) used.set(o.v, new Set(["no"]));
      }
      for (const [name, ms] of used) if (ms.size >= 2 && !ms.has("no") && !types.has(name)) types.set(name, "canvas");
    }

    const found = [];
    const seen = new Set();
    for (let i = 1; i < toks.length - 1; i++) {
      if (toks[i].v !== "." || toks[i].t !== "p") continue;
      const objT = toks[i - 1], memT = toks[i + 1];
      if (memT?.t !== "id" || objT.t !== "id") continue;
      const before = toks[i - 2];
      const name = objT.v, member = memT.v;
      let k = null;
      if (before?.v === "." ) {
        // a.b.member: only names of our own kinds through this./obj. (this.ctx.fill), window.document, and
        // AudioParams (osc.frequency.setValue).
        const owner = toks[i - 3];
        if (owner?.t === "id" && owner.v === "window" && GLOBALS[name] && toks[i - 4]?.v !== ".") k = GLOBALS[name];
        else if (owner?.t === "id" && NODES[kindOf(owner.v)] && (PARAM_NAMES[kindOf(owner.v)] || "").split(" ").includes(name)) k = "param";
        else k = ["canvas", "gl", "audio"].includes(kindOf(name)) ? kindOf(name) : null;
      } else if (GLOBALS[name] && !types.has(name)) k = GLOBALS[name];
      else k = kindOf(name);
      if (!k) continue;
      const K = KINDS[k];
      const after = toks[i + 2];
      const call = after?.v === "(";
      const assign = after?.v === "=" || /^[-+*/%&|^]=$|^(\*\*|&&|\|\||\?\?|<<|>>)=$/.test(after?.v || "");
      if (/^on[a-z]+$|^_/.test(member) || (k === "gl" && /^[A-Z][A-Z0-9_]*$/.test(member))) continue;
      if (defined.has(member) || (K.strict === "near" && bare.has(member))) continue;
      const isMethod = K.methods.has(member), isProp = K.props.has(member);
      let problem = null;
      if (isMethod && assign && k === "canvas") problem = "method-assigned";
      else if (isProp && call) problem = "prop-called";
      else if (!isMethod && !isProp) {
        if (K.strict === "all") problem = call ? "no-method" : assign ? "no-prop-set" : "no-prop";
        else if (K.strict === "calls") {
          if (call) problem = "no-method";
          else if (!assign && member.length >= 4 && [...K.props, ...K.methods].some((m) => lev(m, member) <= 2)) problem = "no-prop";
        } else if (call && /^[a-z]/.test(member) && (hintFor(k, member) || [...K.methods].some((m) => lev(m, member) <= 2))) problem = "no-method";
      }
      if (!problem) continue;
      if (problem === "no-prop") {
        // Feature checks (if (ctx.roundRect), console.exception || ..., typeof x.y) are fine.
        const at = before?.v === "." ? i - 4 : i - 2;
        const head = toks[at];
        if (["||", "&&", "??", "?"].includes(after?.v) || ["typeof", "!", "in"].includes(head?.v) ||
          (after?.v === ")" && head?.v === "(" && /^(if|while)$/.test(toks[at - 1]?.v || ""))) continue;
      }
      const key = `${memT.line}:${k}.${member}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({
        line: memT.line, kind: k, object: name, member, call, assign, problem,
        near: problem.startsWith("no-") ? near(K, member, call) : [], hint: hintFor(k, member), code: lineText(memT.line),
      });
    }
    return found;
  }

  /** One finding in plain words for the model. */
  function say(f) {
    const K = KINDS[f.kind];
    const a = /^[aeiouAEIOU]/.test(K.label) ? "an" : "a";
    const what = `${f.object}.${f.member}`;
    let s;
    switch (f.problem) {
      case "prop-called": s = `${f.member} is ${a} ${K.label} property, not a method: write ${what} = value, don't call it.`; break;
      case "method-assigned": s = `${f.member} is ${a} ${K.label} method, not a property: setting it replaces the method. Call it: ${what}(...).`; break;
      case "no-prop-set": s = `${f.member} is not ${a} ${K.label} property, so setting it does nothing.`; break;
      case "no-prop": s = `${f.member} is not ${a} ${K.label} property.`; break;
      default: s = `${f.member} is not ${a} ${K.label} method.`;
    }
    if (f.near.length) s += ` Real ones near it: ${f.near.join(", ")}.`;
    if (f.hint) s += " " + f.hint;
    return s;
  }

  /** The findings as a short message (the first few; the rest counted). */
  function message(found, max = 4) {
    if (!found.length) return "";
    const lines = found.slice(0, max).map((f) => `- line ${f.line}: ${f.code.length > 90 ? f.code.slice(0, 90) + "…" : f.code}\n  ${say(f)}`);
    if (found.length > max) lines.push(`- and ${found.length - max} more like these.`);
    return lines.join("\n");
  }

  window.NHWebApi = { scan, say, message, tokens, htmlScripts, near, hintFor, KINDS };
})();
