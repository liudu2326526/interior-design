# Vendored browser dependencies

`three-0.160.0-f01d50594f24` contains Three.js 0.160.0 from the npm three package, under the included MIT license. The files are unchanged upstream copies. The list covers the editor's 3D rendering, camera controls and glTF model loading, including GLTFLoader's BufferGeometryUtils dependency. The core uses the upstream minified ES module.

To update the bundle, verify the upstream package version and license, recopy only the required files, and update the import map in `index.html`. The directory suffix is the first 12 hexadecimal characters of the SHA-256 of the file manifest below, with paths in lexical order and one trailing newline per row. Publish a new directory on any change so cached URLs continue to point to the same bytes.

```text
852e0e8699169bf9f6fdc6bda3e682d078dcbc738b5d33e74df594721bff271d  LICENSE
3e690ac7d180b0aadf0891bea39eec643e29e2d3e75c99b18689518665f69ba6  build/three.module.min.js
5a44a9e86a2a0fb11933eed69bc2cd33c76a496854c1aed6ed776efa87d7b064  examples/jsm/controls/OrbitControls.js
b6ac6e2331d02fc877c49727c879b3f78e974dc56f43f2fcb89b03230e1f52ca  examples/jsm/controls/PointerLockControls.js
e21f41b7ef2016f2984a5d27850b42dffa797a6a194a138e288b06576d765a7b  examples/jsm/environments/RoomEnvironment.js
d20aeaf7077c459a8d952d215738d7b44fba028440bb862d84b622a34f0c80bb  examples/jsm/geometries/RoundedBoxGeometry.js
d073b438e6a07e1359741dd5d6c76c953420cc0d4fd84eb1bdde94315540e6a3  examples/jsm/loaders/GLTFLoader.js
a4f0f79184c043f6b9d2654d8ba051e49a7d631d34e8f437c1804798a68c379f  examples/jsm/renderers/CSS2DRenderer.js
9be041e96308775d00e2695cc607645b9a9b64fd7c0e759dd8f7c00a8d92becb  examples/jsm/utils/BufferGeometryUtils.js
83748c5072a5ce96e9d68d8efda908a1f1a06c0b5fd2618edc3e54a361a8fd5b  examples/jsm/utils/SkeletonUtils.js
```
