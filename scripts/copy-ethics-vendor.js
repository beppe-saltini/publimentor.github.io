/**
 * Copies the browser libraries the Ethics checks load on demand into
 * public/vendor/ethics, so they are served from this origin (the Content
 * Security Policy allows no other script source). The files are large, pinned
 * by package.json and not committed; this runs after install and before build.
 */
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const out = path.join(root, "public", "vendor", "ethics");
const files = [
  ["pdfjs-dist/build/pdf.min.mjs", "pdf.min.mjs"],
  ["pdfjs-dist/build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  ["@techstark/opencv-js/dist/opencv.js", "opencv.js"],
  ["utif/UTIF.js", "utif.js"],
  ["pako/dist/pako_inflate.min.js", "pako_inflate.min.js"],
];

// OpenCV.js (Emscripten embind) builds its binding functions from strings with
// `new Function`, which the Content Security Policy forbids (no 'unsafe-eval').
// The four places are replaced here with equivalent closures, as Emscripten
// itself does when built with DYNAMIC_EXECUTION=0 (a fifth patch stops a fetch
// the policy refuses). The package version is
// pinned, so a missing pattern means the package changed and this has to be
// looked at again.
const OPENCV_PATCHES = [
  {
    from: String.raw`return new Function("body","return function "+name+"() {\n"+'    "use strict";'+"    return body.apply(this, arguments);\n"+"};\n")(body)`,
    to: 'var named={};named[name]=function(){"use strict";return body.apply(this,arguments)};return named[name]',
  },
  {
    from: 'return new Function("dynCall","rawFunction",body)(dynCall,rawFunction)',
    to: "return function(){var a=[rawFunction];for(var i=0;i<arguments.length;i++)a.push(arguments[i]);return dynCall.apply(null,a)}",
  },
  {
    // The invoker that converts arguments, calls into WebAssembly and converts the result.
    from: 'var returns=argTypes[0].name!=="void";var argsList="";',
    until: "var invokerFunction=new_(Function,args1).apply(null,args2);return invokerFunction}",
    to:
      'var returns=argTypes[0].name!=="void";var expectedArgCount=argCount-2;' +
      "return function(){" +
      'if(arguments.length!==expectedArgCount){throwBindingError("function "+humanName+" called with "+arguments.length+" arguments, expected "+expectedArgCount+" args!")}' +
      "var destructors=[];var argsWired=new Array(expectedArgCount);var invokerFuncArgs=[cppTargetFunc];var thisWired;" +
      "if(isClassMethodFunc){thisWired=argTypes[1].toWireType(destructors,this);invokerFuncArgs.push(thisWired)}" +
      "for(var i=0;i<expectedArgCount;++i){argsWired[i]=argTypes[i+2].toWireType(destructors,arguments[i]);invokerFuncArgs.push(argsWired[i])}" +
      "var rv=cppInvokerFunc.apply(null,invokerFuncArgs);" +
      "if(needsDestructorStack){runDestructors(destructors)}else{for(var j=isClassMethodFunc?1:2;j<argTypes.length;j++){var param=j===1?thisWired:argsWired[j-2];if(argTypes[j].destructorFunction!==null){argTypes[j].destructorFunction(param)}}}" +
      "if(returns){return argTypes[0].fromWireType(rv)}" +
      "}}",
  },
  {
    // Calls a JavaScript method from C++ (emscripten::val).
    from: 'var params=["retType"];var args=[retType];var argsList="";',
    until: "var invokerFunction=new_(Function,params).apply(null,args);return __emval_addMethodCaller(invokerFunction)}",
    to:
      "var invokerFunction=function(handle,name,destructors,args){" +
      "var argN=new Array(argCount-1);var offset=0;" +
      'for(var i=0;i<argCount-1;++i){argN[i]=types[i+1].readValueFromPointer(args+offset);offset+=types[i+1]["argPackAdvance"]}' +
      "var rv=handle[name].apply(handle,argN);" +
      'for(var j=0;j<argCount-1;++j){if(types[j+1]["deleteObject"]){types[j+1].deleteObject(argN[j])}}' +
      "if(!retType.isVoid){return retType.toWireType(destructors,rv)}" +
      "};return __emval_addMethodCaller(invokerFunction)}",
  },
  {
    // The WebAssembly is embedded as a data: URI. Fetching it is refused by connect-src
    // (and logged as a violation) before the built-in decoder is used, so go there directly.
    from: 'function getBinaryPromise(){if(!wasmBinary&&(ENVIRONMENT_IS_WEB||ENVIRONMENT_IS_WORKER)&&typeof fetch==="function"){',
    to: 'function getBinaryPromise(){if(!wasmBinary&&(ENVIRONMENT_IS_WEB||ENVIRONMENT_IS_WORKER)&&typeof fetch==="function"&&!isDataURI(wasmBinaryFile)){',
  },
];

function fail(reason) {
  console.error(`[ethics-vendor] ${reason}; check scripts/copy-ethics-vendor.js.`);
  process.exit(1);
}

function withoutEval(code) {
  for (const patch of OPENCV_PATCHES) {
    const start = code.indexOf(patch.from);
    if (start < 0 || code.indexOf(patch.from, start + 1) >= 0) fail("opencv.js no longer matches the no-eval patch");
    let end = start + patch.from.length;
    if (patch.until) {
      const untilAt = code.indexOf(patch.until, start);
      if (untilAt < 0 || untilAt - start > 5000) fail("opencv.js no longer matches the no-eval patch");
      end = untilAt + patch.until.length;
    }
    code = code.slice(0, start) + patch.to + code.slice(end);
  }
  if (/new Function\(|new_\(Function|[^.\w]eval\(/.test(code)) fail("opencv.js still evaluates strings after patching");
  return code;
}

fs.mkdirSync(out, { recursive: true });
for (const [from, to] of files) {
  const source = path.join(root, "node_modules", from);
  if (!fs.existsSync(source)) {
    console.error(`[ethics-vendor] Missing ${from}; run npm install.`);
    process.exit(1);
  }
  if (to === "opencv.js") fs.writeFileSync(path.join(out, to), withoutEval(fs.readFileSync(source, "utf8")));
  else fs.copyFileSync(source, path.join(out, to));
}
console.log(`[ethics-vendor] Copied ${files.length} files to public/vendor/ethics`);

// pdf.js ships as an ES module. This small module, loaded with a script tag,
// hands it to the page without involving the bundler.
fs.writeFileSync(
  path.join(out, "pdf-loader.mjs"),
  'import * as pdfjs from "./pdf.min.mjs";\n' +
    'pdfjs.GlobalWorkerOptions.workerSrc = new URL("./pdf.worker.min.mjs", import.meta.url).href;\n' +
    "window.__ethicsPdfjs = pdfjs;\n",
);
