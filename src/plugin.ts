// protoc-gen-es-codec: a protoc plugin generating, for the messages of protoc-gen-es, decoders and
// encoders unrolled per message. See generate.ts.
import { createEcmaScriptPlugin } from "@bufbuild/protoplugin"
import { generateTs } from "./generate.ts"

export const plugin = createEcmaScriptPlugin({
    name: "protoc-gen-es-codec",
    version: "v0.1.0",
    generateTs
})
