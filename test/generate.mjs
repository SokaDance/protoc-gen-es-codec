// Generates the bindings and the codecs of test/testdata into test/gen, with protoc, and compiles
// them into test/gen/js: the generated code is checked by the compiler, in strict mode.
//
//   node test/generate.mjs
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const win = process.platform == "win32"

// a command of the closest node_modules
function findBin(name) {
    for (let dir = here; dir != dirname(dir); dir = dirname(dir)) {
        const bin = join(dir, "node_modules", ".bin", win ? name + ".cmd" : name)
        if (existsSync(bin)) {
            return bin
        }
    }
    throw new Error(name + " not found: npm install")
}

const testdata = join(here, "testdata")
const out = join(here, "gen")
rmSync(out, { recursive: true, force: true })
mkdirSync(out)
const codec = join(here, "..", "bin", win ? "protoc-gen-es-codec.cmd" : "protoc-gen-es-codec")
const options = "target=ts,import_extension=js"
execFileSync(
    "protoc",
    [
        `--plugin=protoc-gen-es=${findBin("protoc-gen-es")}`,
        `--plugin=protoc-gen-es-codec=${codec}`,
        `--proto_path=${testdata}`,
        `--es_out=${out}`,
        `--es_opt=${options}`,
        `--es-codec_out=${out}`,
        `--es-codec_opt=${options}`,
        ...readdirSync(testdata).filter((name) => name.endsWith(".proto"))
    ],
    { stdio: "inherit" }
)
execFileSync(win ? `"${findBin("tsc")}" -p "${join(here, "tsconfig.json")}"` : findBin("tsc"), win ? [] : ["-p", join(here, "tsconfig.json")], {
    stdio: "inherit",
    shell: win
})
