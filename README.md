# protoc-gen-es-codec

A protoc plugin, built on `@bufbuild/protoplugin` as `protoc-gen-es` is. For each `.proto` file it
writes a `<file>_codec.ts` next to the `<file>_pb.ts` of `protoc-gen-es`, with, for each message `M`:

```ts
export function decodeM(bytes: Uint8Array, options?: { recursionLimit?: number }): M
export function encodeM(message: M): Uint8Array
// the same without the entry point, for the codecs of the files that import this one
export function readM(r: BinaryReader, end: number, depth: number, m?: M): M
export function writeM(w: BinaryWriter, m: M): void
```

The messages are the ones of protobuf-es: `decodeM` returns what `fromBinary(MSchema, bytes)` returns,
`encodeM` writes what `toBinary(MSchema, message)` writes, byte for byte. The gain is in the code:
one function per message with a switch on the tag, where protobuf-es calls a closure per field.

## Use

```sh
protoc --plugin=protoc-gen-es-codec=<path>/bin/protoc-gen-es-codec \
  --es-codec_out src --es-codec_opt target=ts,import_extension=js ...
```

The options are the ones of `protoc-gen-es`; only `target=ts` is generated natively. The plugin is
TypeScript run by Node as it is (22.18 or later), and needs `@bufbuild/protoplugin` in `node_modules`.
On Windows, give protoc `bin\protoc-gen-es-codec.cmd` by its full path.

## What is unrolled

The messages of proto3 files. The others go through protobuf-es, as a whole: their `decodeM` and
`encodeM` call `fromBinary` and `toBinary`, and so do the fields of their type. They are:

- the messages of proto2 and editions files (default values, groups, closed enums);
- the messages with a wrapper field (`google.protobuf.StringValue`...) or a `google.protobuf.Struct`
  field, which protobuf-es holds as a value and as a JSON object;
- the messages of the files that are not generated in the same run, the well-known types among them.

## Differences with protobuf-es

- A field of another wire type than the one declared is kept as an unknown field; protobuf-es reads
  it as the declared type.
- An unknown field in a map entry is skipped; protobuf-es does not skip it.
- A message that ends after its length is refused; protobuf-es reads on.
- `readUnknownFields: false` and `writeUnknownFields: false` are not offered: unknown fields are kept.
- An encoder does not check that the message is of its type, and its errors do not name the field.

## Tests

```sh
npm test          # test/testdata: every construct, against protobuf-es, on random messages
```

The tests need `protoc` in the path. They generate the bindings and the codecs of `test/testdata`,
compile them in strict mode, then compare each codec with `fromBinary` and `toBinary`.

## License

MIT, see [LICENSE](LICENSE).
