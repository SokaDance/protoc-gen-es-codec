// What the tests of the generated codecs share: random messages of any type, and the checks of a
// codec against protobuf-es.

import assert from "node:assert/strict"
import { create, fromBinary, ScalarType, toBinary } from "@bufbuild/protobuf"
import { BinaryWriter, WireType } from "@bufbuild/protobuf/wire"
import { isWrapperDesc } from "@bufbuild/protobuf/wkt"

export function rng(seed) {
    let s = seed >>> 0
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0
        return s / 4294967296
    }
}

export function allMessages(parent, out = []) {
    for (const m of parent.kind === "file" ? parent.messages : parent.nestedMessages) {
        out.push(m)
        allMessages(m, out)
    }
    return out
}

const pick = (rand, values) => values[Math.floor(rand() * values.length)]

function randomScalar(rand, type) {
    switch (type) {
        case ScalarType.STRING:
            return pick(rand, ["", "a", "feature_12", "é", "日本語 text", "__proto__", "x".repeat(40), "long é ".repeat(30)])
        case ScalarType.BOOL:
            return rand() < 0.5
        case ScalarType.BYTES:
            return pick(rand, [new Uint8Array(0), new Uint8Array([1, 2, 3]), new Uint8Array(300).fill(7)])
        case ScalarType.DOUBLE:
            return pick(rand, [0, -0, 1.5, -1e300, Number.NaN, Number.POSITIVE_INFINITY, rand()])
        case ScalarType.FLOAT:
            return pick(rand, [0, -0, 1.5, Number.NaN, Number.NEGATIVE_INFINITY, Math.fround(rand())])
        case ScalarType.INT32:
        case ScalarType.SINT32:
        case ScalarType.SFIXED32:
            return pick(rand, [0, 1, -1, 127, 128, -2147483648, 2147483647, Math.floor(rand() * 1e6)])
        case ScalarType.UINT32:
        case ScalarType.FIXED32:
            return pick(rand, [0, 1, 127, 128, 16384, 4294967295, Math.floor(rand() * 1e6)])
        case ScalarType.INT64:
        case ScalarType.SINT64:
        case ScalarType.SFIXED64:
            return pick(rand, [0n, 1n, -1n, 127n, 128n, 2n ** 31n, -(2n ** 31n), 2n ** 53n + 1n, 2n ** 63n - 1n, -(2n ** 63n), 1765000000000n])
        case ScalarType.UINT64:
        case ScalarType.FIXED64:
            return pick(rand, [0n, 1n, 127n, 128n, 2n ** 32n, 2n ** 53n + 1n, 2n ** 64n - 1n, BigInt(Math.floor(rand() * 2 ** 48))])
    }
    throw new Error("scalar type " + type)
}

// a closed enum only has its values
const randomEnum = (rand, desc) => pick(rand, desc.open ? [...desc.values.map((v) => v.number), 0, 9999] : desc.values.map((v) => v.number))

// google.protobuf.FeatureSet.FieldPresence.LEGACY_REQUIRED
const LEGACY_REQUIRED = 3

export function randomMessage(rand, desc, depth) {
    const init = {}
    const some = () => rand() < 0.7
    const size = () => Math.floor(rand() * 4)
    for (const member of desc.members) {
        if (member.kind == "oneof") {
            const field = pick(rand, [...member.fields, undefined])
            if (field !== undefined && !(field.fieldKind == "message" && depth <= 0)) {
                init[member.localName] = { case: field.localName, value: randomSingular(rand, field, depth) }
            }
            continue
        }
        switch (member.fieldKind) {
            case "scalar":
            case "enum":
                if (some() || member.presence == LEGACY_REQUIRED) init[member.localName] = randomSingular(rand, member, depth)
                break
            case "message":
                if (some() && depth > 0) init[member.localName] = randomSingular(rand, member, depth)
                break
            case "list": {
                if (member.listKind == "message" && depth <= 0) break
                const list = []
                for (let i = size(); i > 0; i--) {
                    list.push(
                        member.listKind == "message"
                            ? randomMessage(rand, member.message, depth - 1)
                            : member.listKind == "enum"
                              ? randomEnum(rand, member.enum)
                              : member.longAsString
                                ? String(randomScalar(rand, member.scalar))
                                : randomScalar(rand, member.scalar)
                    )
                }
                init[member.localName] = list
                break
            }
            case "map": {
                if (member.mapKind == "message" && depth <= 0) break
                const map = {}
                for (let i = size(); i > 0; i--) {
                    const key = String(randomScalar(rand, member.mapKey))
                    const value =
                        member.mapKind == "message"
                            ? randomMessage(rand, member.message, depth - 1)
                            : member.mapKind == "enum"
                              ? randomEnum(rand, member.enum)
                              : randomScalar(rand, member.scalar)
                    Object.defineProperty(map, key, { value, enumerable: true, writable: true, configurable: true })
                }
                init[member.localName] = map
                break
            }
        }
    }
    return create(desc, init)
}

function randomSingular(rand, field, depth) {
    switch (field.fieldKind) {
        case "scalar":
            // jstype = JS_STRING
            return field.longAsString ? String(randomScalar(rand, field.scalar)) : randomScalar(rand, field.scalar)
        case "enum":
            return randomEnum(rand, field.enum)
        case "message":
            if (field.message.typeName == "google.protobuf.Struct") {
                // held as a JSON object
                return { a: 1, b: ["x", null, true], c: { d: "e" } }
            }
            if (!field.oneof && isWrapperDesc(field.message)) {
                // held as its value
                return randomScalar(rand, field.message.fields[0].scalar)
            }
            return randomMessage(rand, field.message, depth - 1)
    }
}

// name of the type of a message as protoc-gen-es declares it
const typeName = (desc) => desc.typeName.substring(desc.file.proto.package.length + 1).replace(/\./g, "_")

// codecOf gives the decoder and the encoder of a message in the module of the codec of its file
export function codecOf(module, desc) {
    return { decode: module["decode" + typeName(desc)], encode: module["encode" + typeName(desc)] }
}

// checkDecode decodes with the codec and with protobuf-es, checks that they agree, and that both
// encoders give the same bytes for the result
export function checkDecode(module, desc, bytes) {
    const { decode, encode } = codecOf(module, desc)
    const expected = fromBinary(desc, bytes)
    const actual = decode(bytes)
    assert.deepStrictEqual(actual, expected, desc.typeName)
    assert.deepStrictEqual(Object.keys(actual), Object.keys(expected), desc.typeName)
    assert.deepStrictEqual(encode(actual), toBinary(desc, expected), desc.typeName)
    return actual
}

// checkFile runs the checks that hold for any message on the messages of a file
export function checkFile(module, file, seed) {
    const rand = rng(seed)
    const messages = allMessages(file)
    assert.equal(messages.length, Object.keys(module).filter((name) => name.startsWith("decode")).length, "a codec per message")
    for (const desc of messages) {
        const { decode, encode } = codecOf(module, desc)
        // random messages
        for (let i = 0; i < 60; i++) {
            const message = randomMessage(rand, desc, 4)
            const bytes = toBinary(desc, message)
            assert.deepStrictEqual(encode(message), bytes, desc.typeName)
            checkDecode(module, desc, bytes)
        }
        // two encodings in a row are merged
        for (let i = 0; i < 20; i++) {
            const a = toBinary(desc, randomMessage(rand, desc, 3))
            const b = toBinary(desc, randomMessage(rand, desc, 3))
            const both = new Uint8Array(a.length + b.length)
            both.set(a)
            both.set(b, a.length)
            checkDecode(module, desc, both)
        }
        // unknown fields are kept and written back
        const w = new BinaryWriter()
        w.raw(toBinary(desc, randomMessage(rand, desc, 2)))
        w.tag(5000, WireType.Varint).uint64(1n << 40n)
        w.tag(5001, WireType.LengthDelimited).bytes(new Uint8Array([1, 2, 3]))
        w.tag(5002, WireType.Bit32).fixed32(7)
        w.tag(5003, WireType.Bit64).fixed64(9n)
        w.tag(5004, WireType.StartGroup).tag(1, WireType.Varint).uint32(1).tag(5004, WireType.EndGroup)
        assert.equal(checkDecode(module, desc, w.finish()).$unknown.length, 5, desc.typeName)
        // a truncated message is refused, or read as protobuf-es reads it
        const bytes = toBinary(desc, randomMessage(rand, desc, 3))
        for (let n = 0; n < bytes.length; n += 1 + Math.floor(rand() * 7)) {
            const cut = bytes.subarray(0, n)
            let actual
            try {
                actual = decode(cut)
            } catch {
                continue
            }
            assert.deepStrictEqual(actual, fromBinary(desc, cut), desc.typeName)
        }
    }
}
