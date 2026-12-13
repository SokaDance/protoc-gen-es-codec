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

## Install

The package is on GitHub Packages. Tell npm where the scope is, in `.npmrc`, then install it next to
`protoc-gen-es`:

```
@sokadance:registry=https://npm.pkg.github.com
```

```sh
npm install --save-dev @sokadance/protoc-gen-es-codec
```

GitHub Packages asks for a token to install, even for a public package: a personal access token
with `read:packages`, as `//npm.pkg.github.com/:_authToken=...` in the `.npmrc` of the user.

Without a token, npm installs it from this repository, at a tag, and builds it:

```sh
npm install --save-dev github:SokaDance/protoc-gen-es-codec#v0.1.1
```

## Use

```sh
protoc --plugin=protoc-gen-es-codec=node_modules/.bin/protoc-gen-es-codec \
  --es-codec_out src --es-codec_opt target=ts,import_extension=js ...
```

The options are the ones of `protoc-gen-es`; only `target=ts` is generated natively. On Windows, give
protoc `node_modules\.bin\protoc-gen-es-codec.cmd` by its full path.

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

## Development

```sh
npm test          # test/testdata: every construct, against protobuf-es, on random messages
```

The tests need `protoc` in the path. They build the plugin, generate the bindings and the codecs of
`test/testdata`, compile them in strict mode, then compare each codec with `fromBinary` and
`toBinary`.

A tag `v*` publishes the package, at the version of `package.json`.

## License

MIT, see [LICENSE](LICENSE).
