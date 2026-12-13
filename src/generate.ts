// Generator of protoc-gen-es-codec: for each .proto file, a <file>_codec.ts next to the
// <file>_pb.ts of protoc-gen-es, with a decoder and an encoder per message.
//
// The messages are the ones of protobuf-es (@bufbuild/protobuf v2): what a decoder returns is what
// fromBinary returns, and what an encoder writes is what toBinary writes, byte for byte. The gain
// is in the code: one function per message with a switch on the tag, where protobuf-es goes through
// a closure per field.
//
// A message the generator does not know how to unroll goes through protobuf-es, see fallbackReason.

import { ScalarType, type DescField, type DescFile, type DescMessage, type DescOneof } from "@bufbuild/protobuf"
import { Edition, isWrapperDesc } from "@bufbuild/protobuf/wkt"
import type { GeneratedFile, ImportSymbol, Printable, Schema } from "@bufbuild/protoplugin"

// google.protobuf.FeatureSet.FieldPresence.IMPLICIT
const IMPLICIT = 2

const WIRE_VARINT = 0
const WIRE_BIT64 = 1
const WIRE_LEN = 2
const WIRE_BIT32 = 5

export function generateTs(schema: Schema): void {
    const generated = new Set(schema.files.map((file) => file.name))
    for (const file of schema.files) {
        const messages: DescMessage[] = []
        for (const type of schema.typesInFile(file)) {
            if (type.kind == "message") {
                messages.push(type)
            }
        }
        if (messages.length == 0) {
            continue
        }
        const f = schema.generateFile(file.name + "_codec.ts")
        f.preamble(file)
        const ctx = new Context(f, file, generated)
        for (const message of messages) {
            if (fallbackReason(message) === undefined) {
                generateRead(ctx, message)
                generateWrite(ctx, message)
            }
            generateEntryPoints(ctx, message)
        }
        ctx.printHelpers()
    }
}

// fallbackReason tells why a message is not unrolled, undefined when it is. Such a message is read
// and written by protobuf-es, as a whole: its entry points and the fields of its type call
// fromBinary and toBinary.
export function fallbackReason(message: DescMessage): string | undefined {
    if (message.file.edition != Edition.EDITION_PROTO3) {
        // proto2 and editions: default values and presence on the prototype chain, groups, closed enums
        return "not proto3"
    }
    for (const field of message.fields) {
        if (field.message !== undefined) {
            if (field.message.typeName == "google.protobuf.Struct") {
                return `${field.name} is a google.protobuf.Struct, held as a JSON object`
            }
            if (field.fieldKind == "message" && !field.oneof && isWrapperDesc(field.message)) {
                return `${field.name} is a wrapper, held as its value`
            }
            if ((field.fieldKind == "message" || field.fieldKind == "list") && field.delimitedEncoding) {
                return `${field.name} is a group`
            }
        }
        if (field.enum !== undefined && !field.enum.open) {
            return `${field.name} is a closed enum`
        }
    }
    return undefined
}

class Context {
    readonly reader: ImportSymbol
    readonly writer: ImportSymbol
    // messages read and written through protobuf-es, by the name of their helpers
    private readonly fallbacks = new Map<string, DescMessage>()
    private unknown = false
    private setOwn = false
    private zero64 = false

    readonly f: GeneratedFile
    readonly file: DescFile
    // names of the files of this run: their messages have a codec
    private readonly generated: Set<string>

    constructor(f: GeneratedFile, file: DescFile, generated: Set<string>) {
        this.f = f
        this.file = file
        this.generated = generated
        this.reader = f.import("BinaryReader", "@bufbuild/protobuf/wire")
        this.writer = f.import("BinaryWriter", "@bufbuild/protobuf/wire")
    }

    // name of the type of a message as protoc-gen-es declares it, part of the names of its functions
    name(message: DescMessage): string {
        return this.f.importShape(message).name
    }

    // unrolled tells if a message has read and write functions, here or in the codec of its file
    unrolled(message: DescMessage): boolean {
        return this.generated.has(message.file.name) && fallbackReason(message) === undefined
    }

    // fn is the read or the write function of an unrolled message
    fn(prefix: "read" | "write", message: DescMessage): Printable {
        const name = prefix + this.name(message)
        return message.file === this.file ? name : this.f.import(name, "./" + message.file.name + "_codec.js")
    }

    // readChild is the expression reading a message field, a length then the message, merged into
    // existing when there is one
    readChild(message: DescMessage, existing?: Printable): Printable {
        const more: Printable = existing === undefined ? [] : [", ", existing]
        if (this.unrolled(message)) {
            return [this.fn("read", message), "(r, r.uint32() + r.pos, depth - 1", more, ")"]
        }
        const id = message.typeName.replace(/\./g, "_")
        this.fallbacks.set(id, message)
        return ["$read_", id, "(r, depth - 1", more, ")"]
    }

    // writeChild is the statements writing a message field, tag included
    writeChild(tag: number, message: DescMessage, value: Printable): Printable {
        if (this.unrolled(message)) {
            return ["w.uint32(", tag, ").fork(); ", this.fn("write", message), "(w, ", value, "); w.join();"]
        }
        return ["w.uint32(", tag, ").bytes(", this.f.runtime.toBinary, "(", this.f.importSchema(message), ", ", value, "));"]
    }

    useUnknown(): void {
        this.unknown = true
    }

    useSetOwn(): string {
        this.setOwn = true
        return "$setOwn"
    }

    useZero64(): string {
        this.zero64 = true
        return "$zero64"
    }

    printHelpers(): void {
        const f = this.f
        for (const [id, message] of this.fallbacks) {
            const type = f.importShape(message)
            const desc = f.importSchema(message)
            f.print()
            f.print("// ", message.typeName, " is read by protobuf-es")
            f.print("function $read_", id, "(r: ", this.reader, ", depth: number, m?: ", type, "): ", type, " {")
            f.print("  const options = { recursionLimit: depth };")
            f.print("  return m === undefined")
            f.print("    ? ", f.runtime.fromBinary, "(", desc, ", r.bytes(), options)")
            f.print("    : ", f.import("mergeFromBinary", "@bufbuild/protobuf"), "(", desc, ", m, r.bytes(), options);")
            f.print("}")
        }
        if (this.unknown) {
            const message = f.import("Message", "@bufbuild/protobuf", true)
            f.print()
            f.print("// A field the message does not have, or of another wire type than declared, is kept as it is")
            f.print("function $readUnknown(r: ", this.reader, ", tag: number, depth: number, m: ", message, "): void {")
            f.print("  const no = tag >>> 3, wireType = tag & 7;")
            f.print("  if (no === 0 || wireType > 5) {")
            f.print(`    throw new Error("illegal tag: field no " + no + " wire type " + wireType);`)
            f.print("  }")
            f.print("  const data = r.skip(wireType, no, depth - 1);")
            f.print("  if (m.$unknown === undefined) {")
            f.print("    m.$unknown = [];")
            f.print("  }")
            f.print("  m.$unknown.push({ no, wireType, data });")
            f.print("}")
            f.print()
            f.print("function $writeUnknown(w: ", this.writer, ", unknown: NonNullable<", message, `["$unknown"]>): void {`)
            f.print("  for (let i = 0; i < unknown.length; i++) {")
            f.print("    const u = unknown[i];")
            f.print("    w.tag(u.no, u.wireType).raw(u.data);")
            f.print("  }")
            f.print("}")
        }
        if (this.setOwn) {
            f.print()
            f.print(`// A map may have the key "__proto__"`)
            f.print("function $setOwn<V>(map: { [key: string]: V }, key: string, value: V): void {")
            f.print(`  if (key === "__proto__") {`)
            f.print("    Object.defineProperty(map, key, { value, writable: true, enumerable: true, configurable: true });")
            f.print("  } else {")
            f.print("    map[key] = value;")
            f.print("  }")
            f.print("}")
        }
        if (this.zero64) {
            f.print()
            f.print("const $zero64 = ", f.runtime.protoInt64, ".zero;")
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Scalars
// ---------------------------------------------------------------------------------------------

function wireType(scalar: ScalarType): number {
    switch (scalar) {
        case ScalarType.STRING:
        case ScalarType.BYTES:
            return WIRE_LEN
        case ScalarType.DOUBLE:
        case ScalarType.FIXED64:
        case ScalarType.SFIXED64:
            return WIRE_BIT64
        case ScalarType.FLOAT:
        case ScalarType.FIXED32:
        case ScalarType.SFIXED32:
            return WIRE_BIT32
        default:
            return WIRE_VARINT
    }
}

// name of the method of BinaryReader and of BinaryWriter of a scalar type
function method(scalar: ScalarType): string {
    return ScalarType[scalar].toLowerCase()
}

function is64(scalar: ScalarType): boolean {
    switch (scalar) {
        case ScalarType.INT64:
        case ScalarType.UINT64:
        case ScalarType.FIXED64:
        case ScalarType.SFIXED64:
        case ScalarType.SINT64:
            return true
    }
    return false
}

// readScalar is the expression reading a scalar value
function readScalar(scalar: ScalarType, longAsString: boolean, utf8Validation: boolean): string {
    if (scalar == ScalarType.STRING) {
        return `r.string(${utf8Validation})`
    }
    if (is64(scalar)) {
        return longAsString ? `String(r.${method(scalar)}())` : `(r.${method(scalar)}() as bigint)`
    }
    return `r.${method(scalar)}()`
}

// zeroScalar is the zero value of a scalar as protobuf-es holds it
function zeroScalar(ctx: Context, scalar: ScalarType, longAsString: boolean): string {
    switch (scalar) {
        case ScalarType.STRING:
            return `""`
        case ScalarType.BOOL:
            return "false"
        case ScalarType.BYTES:
            return "new Uint8Array(0)"
    }
    if (is64(scalar)) {
        return longAsString ? `"0"` : ctx.useZero64()
    }
    return "0"
}

// isSet is the condition under which a field of implicit presence is written: it is not its zero value
function isSet(ctx: Context, scalar: ScalarType, longAsString: boolean, value: string): string {
    switch (scalar) {
        case ScalarType.STRING:
            return `${value} !== ""`
        case ScalarType.BOOL:
            return `${value} !== false`
        case ScalarType.BYTES:
            return `${value}.byteLength > 0`
        case ScalarType.DOUBLE:
        case ScalarType.FLOAT:
            // -0 is written
            return `!Object.is(${value}, 0)`
    }
    if (is64(scalar)) {
        // as a string, "0" is not the only zero
        return longAsString ? `Number(${value}) !== 0` : `${value} !== ${ctx.useZero64()}`
    }
    return `${value} !== 0`
}

function tagOf(field: DescField, wire: number): number {
    return ((field.number << 3) | wire) >>> 0
}

// ---------------------------------------------------------------------------------------------
// Decoder
// ---------------------------------------------------------------------------------------------

// zeroMessage is the message protobuf-es creates: the members in their order, without the fields
// of explicit presence
function zeroMessage(ctx: Context, message: DescMessage): string {
    const members = [`$typeName: ${JSON.stringify(message.typeName)}`]
    for (const member of message.members) {
        if (member.kind == "oneof") {
            members.push(`${member.localName}: { case: undefined }`)
            continue
        }
        switch (member.fieldKind) {
            case "list":
                members.push(`${member.localName}: []`)
                break
            case "map":
                members.push(`${member.localName}: {}`)
                break
            case "scalar":
                if (member.presence == IMPLICIT) {
                    members.push(`${member.localName}: ${zeroScalar(ctx, member.scalar, member.longAsString)}`)
                }
                break
            case "enum":
                if (member.presence == IMPLICIT) {
                    members.push(`${member.localName}: ${member.enum.values[0].number}`)
                }
                break
        }
    }
    return `{ ${members.join(", ")} }`
}

function generateRead(ctx: Context, message: DescMessage): void {
    const f = ctx.f
    const type = f.importShape(message)
    ctx.useUnknown()
    f.print()
    f.print("/**")
    f.print(" * Reads a ", message.typeName, " up to end, into m when given.")
    f.print(" */")
    f.print(f.export("function", "read" + type.name), "(r: ", ctx.reader, ", end: number, depth: number, m?: ", type, "): ", type, " {")
    f.print("  if (depth <= 0) {")
    f.print(`    throw new Error("cannot decode message `, message.typeName, ` from binary: maximum recursion depth reached");`)
    f.print("  }")
    f.print("  if (end > r.len) {")
    f.print(`    throw new RangeError("premature EOF");`)
    f.print("  }")
    f.print("  if (m === undefined) {")
    f.print("    m = ", zeroMessage(ctx, message), ";")
    f.print("  }")
    f.print("  while (r.pos < end) {")
    f.print("    const tag = r.uint32();")
    f.print("    switch (tag) {")
    for (const field of message.fields) {
        for (const line of readCases(ctx, field)) {
            f.print("      ", line)
        }
    }
    f.print("      default:")
    f.print("        $readUnknown(r, tag, depth, m);")
    f.print("    }")
    f.print("  }")
    f.print("  if (r.pos !== end) {")
    f.print(`    throw new RangeError("premature EOF");`)
    f.print("  }")
    f.print("  return m;")
    f.print("}")
}

// readCases is the cases of the switch on the tag for a field, one printable per line
function readCases(ctx: Context, field: DescField): Printable[] {
    const name = field.localName
    const oneof = field.oneof?.localName
    // set a singular value
    const set = (value: Printable): Printable =>
        oneof === undefined ? ["m.", name, " = ", value, ";"] : ["m.", oneof, " = { case: ", JSON.stringify(name), ", value: ", value, " };"]
    switch (field.fieldKind) {
        case "scalar":
            return [
                ["case ", tagOf(field, wireType(field.scalar)), ":"],
                ["  ", set(readScalar(field.scalar, field.longAsString, field.utf8Validation))],
                "  break;"
            ]
        case "enum":
            return [["case ", tagOf(field, WIRE_VARINT), ":"], ["  ", set("r.int32()")], "  break;"]
        case "message":
            if (oneof === undefined) {
                return [["case ", tagOf(field, WIRE_LEN), ":"], ["  ", set(ctx.readChild(field.message, ["m.", name]))], "  break;"]
            }
            // a message met again is merged into the one of the same case
            return [
                ["case ", tagOf(field, WIRE_LEN), ": {"],
                ["  const o = m.", oneof, ";"],
                ["  ", set(ctx.readChild(field.message, ["o.case === ", JSON.stringify(name), " ? o.value : undefined"]))],
                "  break;",
                "}"
            ]
        case "list": {
            if (field.listKind == "message") {
                return [["case ", tagOf(field, WIRE_LEN), ":"], ["  m.", name, ".push(", ctx.readChild(field.message), ");"], "  break;"]
            }
            const scalar = field.listKind == "enum" ? ScalarType.INT32 : field.scalar
            const read = readScalar(scalar, field.listKind == "scalar" && field.longAsString, field.utf8Validation)
            const wire = wireType(scalar)
            const lines: Printable[] = [["case ", tagOf(field, wire), ":"], ["  m.", name, ".push(", read, ");"], "  break;"]
            if (wire != WIRE_LEN) {
                // packed, read whatever the declaration says
                lines.push(
                    ["case ", tagOf(field, WIRE_LEN), ": {"],
                    "  const e = r.uint32() + r.pos;",
                    "  while (r.pos < e) {",
                    ["    m.", name, ".push(", read, ");"],
                    "  }",
                    "  break;",
                    "}"
                )
            }
            return lines
        }
        case "map":
            return readMapCase(ctx, field)
    }
}

function readMapCase(ctx: Context, field: DescField & { fieldKind: "map" }): Printable[] {
    // the key as the property name it becomes
    let key: string, keyZero: string
    switch (field.mapKey) {
        case ScalarType.STRING:
            key = readScalar(field.mapKey, false, field.utf8Validation)
            keyZero = `""`
            break
        case ScalarType.BOOL:
            key = "String(r.bool())"
            keyZero = `"false"`
            break
        default:
            if (is64(field.mapKey)) {
                key = readScalar(field.mapKey, true, false)
                keyZero = `"0"`
            } else {
                key = readScalar(field.mapKey, false, false)
                keyZero = "0"
            }
    }
    let declare: Printable, value: Printable, valueTag: number, result: Printable
    switch (field.mapKind) {
        case "scalar":
            declare =
                field.scalar == ScalarType.BYTES
                    ? "let v: Uint8Array = new Uint8Array(0);"
                    : ["let v = ", zeroScalar(ctx, field.scalar, false), ";"]
            value = readScalar(field.scalar, false, field.utf8Validation)
            valueTag = (2 << 3) | wireType(field.scalar)
            result = "v"
            break
        case "enum":
            declare = ["let v: ", ctx.f.importShape(field.enum), " = ", field.enum.values[0].number, ";"]
            value = "r.int32()"
            valueTag = (2 << 3) | WIRE_VARINT
            result = "v"
            break
        case "message":
            declare = ["let v: ", ctx.f.importShape(field.message), " | undefined;"]
            value = ctx.readChild(field.message, "v")
            valueTag = (2 << 3) | WIRE_LEN
            result = ["v ?? ", ctx.f.runtime.create, "(", ctx.f.importSchema(field.message), ")"]
            break
    }
    const keyTag = (1 << 3) | wireType(field.mapKey)
    const assign: Printable =
        field.mapKey == ScalarType.STRING
            ? [ctx.useSetOwn(), "(m.", field.localName, ", k, ", result, ");"]
            : ["m.", field.localName, "[k] = ", result, ";"]
    return [
        ["case ", tagOf(field, WIRE_LEN), ": {"],
        "  const e = r.uint32() + r.pos;",
        ["  let k = ", keyZero, ";"],
        ["  ", declare],
        "  while (r.pos < e) {",
        "    const t = r.uint32();",
        ["    if (t === ", keyTag, ") {"],
        ["      k = ", key, ";"],
        ["    } else if (t === ", valueTag, ") {"],
        ["      v = ", value, ";"],
        "    } else {",
        "      r.skip(t & 7, t >>> 3, depth - 1);",
        "    }",
        "  }",
        ["  ", assign],
        "  break;",
        "}"
    ]
}

// ---------------------------------------------------------------------------------------------
// Encoder
// ---------------------------------------------------------------------------------------------

function generateWrite(ctx: Context, message: DescMessage): void {
    const f = ctx.f
    const type = f.importShape(message)
    ctx.useUnknown()
    f.print()
    f.print("/**")
    f.print(" * Writes a ", message.typeName, ", without its length.")
    f.print(" */")
    f.print(f.export("function", "write" + type.name), "(w: ", ctx.writer, ", m: ", type, "): void {")
    // in the order of the field numbers, as protobuf-es: the fields of a oneof may be apart
    const fields = message.fields.concat().sort((a, b) => a.number - b.number)
    for (let i = 0; i < fields.length; ) {
        const oneof = fields[i].oneof
        if (oneof === undefined) {
            for (const line of writeField(ctx, fields[i])) {
                f.print("  ", line)
            }
            i++
            continue
        }
        let j = i
        while (j < fields.length && fields[j].oneof === oneof) {
            j++
        }
        for (const line of writeOneof(ctx, oneof, fields.slice(i, j))) {
            f.print("  ", line)
        }
        i = j
    }
    f.print("  if (m.$unknown !== undefined) {")
    f.print("    $writeUnknown(w, m.$unknown);")
    f.print("  }")
    f.print("}")
}

// writeValue is the statements writing a singular value, tag included
function writeValue(ctx: Context, field: DescField, value: string): Printable {
    switch (field.fieldKind) {
        case "scalar":
            return ["w.uint32(", tagOf(field, wireType(field.scalar)), ").", method(field.scalar), "(", value, ");"]
        case "enum":
            return ["w.uint32(", tagOf(field, WIRE_VARINT), ").int32(", value, ");"]
        case "message":
            return ctx.writeChild(tagOf(field, WIRE_LEN), field.message, value)
    }
    throw new Error(`${field} is not singular`)
}

function writeOneof(ctx: Context, oneof: DescOneof, fields: DescField[]): Printable[] {
    const lines: Printable[] = [["switch (m.", oneof.localName, ".case) {"]]
    for (const field of fields) {
        lines.push(
            ["  case ", JSON.stringify(field.localName), ":"],
            ["    ", writeValue(ctx, field, `m.${oneof.localName}.value`)],
            "    break;"
        )
    }
    lines.push("}")
    return lines
}

function writeField(ctx: Context, field: DescField): Printable[] {
    const value = `m.${field.localName}`
    switch (field.fieldKind) {
        case "scalar":
        case "enum": {
            let condition: string
            if (field.presence != IMPLICIT) {
                condition = `${value} !== undefined`
            } else if (field.fieldKind == "enum") {
                condition = `${value} !== ${field.enum.values[0].number}`
            } else {
                condition = isSet(ctx, field.scalar, field.longAsString, value)
            }
            return [["if (", condition, ") {"], ["  ", writeValue(ctx, field, value)], "}"]
        }
        case "message":
            return [["if (", value, " !== undefined) {"], ["  ", writeValue(ctx, field, value)], "}"]
        case "list": {
            const loop = ["for (let i = 0; i < ", value, ".length; i++) {"]
            if (field.listKind == "message") {
                return [loop, ["  ", ctx.writeChild(tagOf(field, WIRE_LEN), field.message, value + "[i]")], "}"]
            }
            const scalar = field.listKind == "enum" ? ScalarType.INT32 : field.scalar
            if (field.packed) {
                return [
                    ["if (", value, ".length > 0) {"],
                    ["  w.uint32(", tagOf(field, WIRE_LEN), ").fork();"],
                    ["  ", loop],
                    ["    w.", method(scalar), "(", value, "[i]);"],
                    "  }",
                    "  w.join();",
                    "}"
                ]
            }
            return [loop, ["  w.uint32(", tagOf(field, wireType(scalar)), ").", method(scalar), "(", value, "[i]);"], "}"]
        }
        case "map": {
            // the key, a property name, back to its type; the writer takes a 64-bit integer as a string
            let key: string
            switch (field.mapKey) {
                case ScalarType.BOOL:
                    key = `k === "true"`
                    break
                case ScalarType.STRING:
                    key = "k"
                    break
                default:
                    key = is64(field.mapKey) ? "k" : "Number.parseInt(k)"
            }
            let write: Printable
            switch (field.mapKind) {
                case "scalar":
                    write = ["w.uint32(", (2 << 3) | wireType(field.scalar), ").", method(field.scalar), "(v);"]
                    break
                case "enum":
                    write = ["w.uint32(", (2 << 3) | WIRE_VARINT, ").int32(v);"]
                    break
                case "message":
                    write = ctx.writeChild((2 << 3) | WIRE_LEN, field.message, "v")
                    break
            }
            return [
                ["for (const [k, v] of Object.entries(", value, ")) {"],
                ["  w.uint32(", tagOf(field, WIRE_LEN), ").fork();"],
                ["  w.uint32(", (1 << 3) | wireType(field.mapKey), ").", method(field.mapKey), "(", key, ");"],
                ["  ", write],
                "  w.join();",
                "}"
            ]
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------------------------

function generateEntryPoints(ctx: Context, message: DescMessage): void {
    const f = ctx.f
    const type = f.importShape(message)
    const reason = fallbackReason(message)
    f.print()
    f.print("/**")
    f.print(" * Decodes a ", message.typeName, ", as fromBinary does.")
    if (reason !== undefined) {
        f.print(" * Through protobuf-es: ", reason, ".")
    }
    f.print(" */")
    f.print(f.export("function", "decode" + type.name), "(bytes: Uint8Array, options?: { recursionLimit?: number }): ", type, " {")
    if (reason === undefined) {
        f.print("  const r = new ", ctx.reader, "(bytes);")
        f.print("  return read", type.name, "(r, r.len, options?.recursionLimit ?? 100);")
    } else {
        f.print("  return ", f.runtime.fromBinary, "(", f.importSchema(message), ", bytes, options);")
    }
    f.print("}")
    f.print()
    f.print("/**")
    f.print(" * Encodes a ", message.typeName, ", as toBinary does.")
    if (reason !== undefined) {
        f.print(" * Through protobuf-es: ", reason, ".")
    }
    f.print(" */")
    f.print(f.export("function", "encode" + type.name), "(message: ", type, "): Uint8Array {")
    if (reason === undefined) {
        f.print("  const w = new ", ctx.writer, "();")
        f.print("  write", type.name, "(w, message);")
        f.print("  return w.finish();")
    } else {
        f.print("  return ", f.runtime.toBinary, "(", f.importSchema(message), ", message);")
    }
    f.print("}")
}
