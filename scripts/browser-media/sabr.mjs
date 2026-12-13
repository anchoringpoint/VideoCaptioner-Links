import {build} from "esbuild";
import {fileURLToPath} from "node:url";

await build({
  stdin: {
    contents: 'export {SabrStream} from "googlevideo/sabr-stream"; export {buildSabrFormat, EnabledTrackTypes} from "googlevideo/utils";',
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  outfile: process.argv[2],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "chrome116",
});
