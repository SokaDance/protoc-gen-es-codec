// The codecs generated for test/testdata against protobuf-es: every construct the generator
// unrolls, and the messages it leaves to protobuf-es.
//
//   node test/generate.mjs && node --test test/fixture.test.mjs

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { create, toBinary } from "@bufbuild/protobuf"
import { BinaryWriter, WireType } from "@bufbuild/protobuf/wire"
import * as fixtureCodec from "./gen/js/fixture_codec.js"
import * as fixture from "./gen/js/fixture_pb.js"
import * as legacyCodec from "./gen/js/legacy_codec.js"
import * as legacy from "./gen/js/legacy_pb.js"
import * as otherCodec from "./gen/js/other_codec.js"
import * as other from "./gen/js/other_pb.js"
import { checkDecode, checkFile } from "./harness.mjs"

test("fixture.proto", () => {
    checkFile(fixtureCodec, fixture.file_fixture, 1)
})

test("other.proto, imported", () => {
    checkFile(otherCodec, other.file_other, 2)
})

test("legacy.proto, proto2 left to protobuf-es", () => {
    checkFile(legacyCodec, legacy.file_legacy, 3)
})

test("the messages unrolled and the ones left to protobuf-es", () => {
    const unrolled = Object.keys(fixtureCodec).filter((name) => name.startsWith("read")).map((name) => name.substring(4))
    assert.deepStrictEqual(unrolled.sort(), [
        "Empty", "External", "Holder", "Lists", "Maps", "Names", "Oneofs", "Optionals", "Outer", "Outer_Inner", "Outer_Inner_Deep", "Scalars", "Tree"
    ])
    assert.deepStrictEqual(Object.keys(legacyCodec).filter((name) => name.startsWith("read")), [])
})

test("packed and unpacked lists are read in both forms", () => {
    const w = new BinaryWriter()
    // f_int32, packed: unpacked
    w.tag(3, WireType.Varint).int32(-1).tag(3, WireType.Varint).int32(2)
    // f_unpacked, not packed: packed
    w.tag(19, WireType.LengthDelimited).fork().int32(7).int32(-8).join()
    // f_enum_unpacked: packed
    w.tag(20, WireType.LengthDelimited).fork().int32(5).int32(1).join()
    const lists = checkDecode(fixtureCodec, fixture.ListsSchema, w.finish())
    assert.deepStrictEqual(lists.fInt32, [-1, 2])
    assert.deepStrictEqual(lists.fUnpacked, [7, -8])
    assert.deepStrictEqual(lists.fEnumUnpacked, [5, 1])
})

test("a map entry without key or value has their zero values, and may be named __proto__", () => {
    const w = new BinaryWriter()
    w.tag(1, WireType.LengthDelimited).fork().join() // strings: "" -> ""
    w.tag(1, WireType.LengthDelimited).fork().tag(1, WireType.LengthDelimited).string("__proto__").tag(2, WireType.LengthDelimited).string("x").join()
    w.tag(2, WireType.LengthDelimited).fork().tag(1, WireType.Varint).int32(-3).join() // messages: -3 -> empty
    w.tag(3, WireType.LengthDelimited).fork().join() // enums: false -> 0
    w.tag(4, WireType.LengthDelimited).fork().tag(2, WireType.LengthDelimited).bytes(new Uint8Array(0)).join() // bytes: 0 -> empty
    w.tag(7, WireType.LengthDelimited).fork().tag(1, WireType.Bit32).fixed32(4).join() // others: 4 -> empty
    w.tag(9, WireType.LengthDelimited).fork().join() // wrapped: 0 -> empty
    const maps = checkDecode(fixtureCodec, fixture.MapsSchema, w.finish())
    assert.deepStrictEqual(Object.keys(maps.strings), ["", "__proto__"])
    assert.deepStrictEqual(maps.messages[-3], create(fixture.ScalarsSchema))
    assert.deepStrictEqual(maps.enums, { false: 0 })
    assert.deepStrictEqual(maps.bytes, { 0: new Uint8Array(0) })
    assert.deepStrictEqual(maps.others[4], create(other.OtherSchema))
})

test("a message of a oneof met again is merged, another case replaces it", () => {
    const a = toBinary(fixture.OneofsSchema, create(fixture.OneofsSchema, { choice: { case: "scalars", value: { fInt32: 1 } } }))
    const b = toBinary(fixture.OneofsSchema, create(fixture.OneofsSchema, { choice: { case: "scalars", value: { fString: "x" } } }))
    const c = toBinary(fixture.OneofsSchema, create(fixture.OneofsSchema, { choice: { case: "text", value: "t" } }))
    let merged = checkDecode(fixtureCodec, fixture.OneofsSchema, new Uint8Array([...a, ...b]))
    assert.equal(merged.choice.value.fInt32, 1)
    assert.equal(merged.choice.value.fString, "x")
    merged = checkDecode(fixtureCodec, fixture.OneofsSchema, new Uint8Array([...a, ...c, ...b]))
    assert.equal(merged.choice.value.fInt32, 0)
})

test("an unknown field in a map entry is skipped", () => {
    // protobuf-es does not skip it, and fails on what follows
    const w = new BinaryWriter()
    w.tag(10, WireType.LengthDelimited).fork().tag(9, WireType.LengthDelimited).string("?").tag(1, WireType.Varint).uint32(3).tag(2, WireType.Varint).bool(true).join()
    assert.deepStrictEqual(fixtureCodec.decodeMaps(w.finish()).bools, { 3: true })
})

test("the generated files name the version of the package", () => {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
    const lines = readFileSync(new URL("./gen/fixture_codec.ts", import.meta.url), "utf8").split("\n")
    const header = lines.find((line) => line.startsWith("// @generated by"))
    assert.equal(header, `// @generated by protoc-gen-es-codec v${version} with parameter "target=ts,import_extension=js"`)
})
