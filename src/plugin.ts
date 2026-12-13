// protoc-gen-es-codec: a protoc plugin generating, for the messages of protoc-gen-es, decoders and
// encoders unrolled per message. See generate.ts.
import { readFileSync } from "node:fs"
import { createEcmaScriptPlugin } from "@bufbuild/protoplugin"
import { generateTs } from "./generate.ts"

// the version of the package, written in the header of the generated files
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }

export const plugin = createEcmaScriptPlugin({
    name: "protoc-gen-es-codec",
    version: "v" + version,
    generateTs
})
