# Changelog

## [0.9.0](https://github.com/tzuyi0817/PDF-signature/compare/v0.8.0...v0.9.0) (2026-12-09)

### Features

- overlay signatures on the original PDF when exporting, falling back to a raster export ([866ca10](https://github.com/tzuyi0817/PDF-signature/commit/866ca101ec3e14fd58ca5ef60ee3ca66d05f0606))
- keep the original PDF and store per-page signature overlays with a thumbnail ([06f3a20](https://github.com/tzuyi0817/PDF-signature/commit/06f3a203cc3e5228713c54fbace8d875216cb6ac))
- keep existing overlays fixed and add new signatures as a layer when re-editing ([660d9e9](https://github.com/tzuyi0817/PDF-signature/commit/660d9e9b7092dbc1da780179706d755088094cd6))
- export image originals as a single-page PDF and drop stale encryption from protected sources ([6609932](https://github.com/tzuyi0817/PDF-signature/commit/6609932b349a053284f4c23879682bf63bf71faa))
- render the complete-page preview from the original PDF with overlays on top ([069243d](https://github.com/tzuyi0817/PDF-signature/commit/069243d2ce01f01fad4117f431e91142b7e85a7f))
- read the stored first-page thumbnail in the file list ([215645d](https://github.com/tzuyi0817/PDF-signature/commit/215645d49c922948d050ef64d260a7c29a528962))

### Bug Fixes

- detecting `requestIdleCallback` support in Safari ([7262438](https://github.com/tzuyi0817/PDF-signature/commit/72624386c876b894a391b5a61fc6e923546d7fd8))
- harden re-editing, export and storage of signed documents ([4f6817f](https://github.com/tzuyi0817/PDF-signature/commit/4f6817f09701c35ff6b78622cb1dbd5b45a09894))
- keep memory and IndexedDB in sync when a document write fails ([24cb51d](https://github.com/tzuyi0817/PDF-signature/commit/24cb51dc7400f8477a27acf19940a7533f998249))
- roll back unsaved merges, guard renames and restores against failed writes ([d13caeb](https://github.com/tzuyi0817/PDF-signature/commit/d13caeb3bc9ffed9a6b8e9fae0eb0988bf38ccc9))
- keep the newest copy when moving or loading duplicate documents ([cae155d](https://github.com/tzuyi0817/PDF-signature/commit/cae155df2227c9b7b3da2b702272e32f4dbfbf3d))
- keep the newer copy when saving a document opened from an outdated version ([05ffd73](https://github.com/tzuyi0817/PDF-signature/commit/05ffd732eb35be0395e20f295769ffcf25e1c5c6))
- track home selection by id, allow clearing it during restores, and mark disabled checkboxes ([71abe88](https://github.com/tzuyi0817/PDF-signature/commit/71abe88609ec1624c3adcf318d216a10de3c4034))
- derive home selection state from the batch ([4a93499](https://github.com/tzuyi0817/PDF-signature/commit/4a93499cb442b84ec784b0cf99e92bf142935238))
- keep other tabs' writes when saving the document lists ([dfb15c9](https://github.com/tzuyi0817/PDF-signature/commit/dfb15c9e69fb5944702be785bf1dcecc207e4b00))
- move a document signed while archived or trashed back to the file list ([533610b](https://github.com/tzuyi0817/PDF-signature/commit/533610b869b08911febaca2ff88671a7a7f242ed))
- keep the selection right when a move only partly succeeds ([18d1e80](https://github.com/tzuyi0817/PDF-signature/commit/18d1e80375fb4f9bb381025c9f7fb2c57d37ceb0))
- move documents between lists in a single transaction ([6a3e611](https://github.com/tzuyi0817/PDF-signature/commit/6a3e611653c86dc272e94fb5e1f38d383611e5c6))

## [0.8.0](https://github.com/tzuyi0817/PDF-signature/compare/v0.7.0...v0.8.0) (2026-07-11)

### Features

- move files to trash when deleting folder ([f5362ec](https://github.com/tzuyi0817/PDF-signature/commit/f5362ec2341ac5af33f7ea02918f9d17cf01cdae))
- support drag and drop to move files and folders on home page ([9b45e32](https://github.com/tzuyi0817/PDF-signature/commit/9b45e32b11c8a3fe4f2a0374727f2d742536ac22))
- support batch drag and drop for selected items ([6342a6c](https://github.com/tzuyi0817/PDF-signature/commit/6342a6c2f897d1ef51aa2a2997fa2debb4c217a5))

## [0.7.0](https://github.com/tzuyi0817/PDF-signature/compare/v0.6.0...v0.7.0) (2026-03-25)

### Features

- organize files with folders (create, rename, delete, move) ([13941f5](https://github.com/tzuyi0817/PDF-signature/commit/13941f5c6ec24eda7e72212408da3e66acf12d1a))
- folders batch selected for moving or deleting ([d2f28f2](https://github.com/tzuyi0817/PDF-signature/commit/d2f28f2c410c75420d728c76d757003a1541cd8d))
- new folders can be added to an empty directory ([17b809e](https://github.com/tzuyi0817/PDF-signature/commit/17b809e0e1ecb3d19d49135d51f31a7af71d7c27))

## [0.6.0](https://github.com/tzuyi0817/PDF-signature/compare/v0.5.7...v0.6.0) (2026-03-23)

### Features

- add dark mode theme toggle ([dfedd90](https://github.com/tzuyi0817/PDF-signature/commit/dfedd90deb6840146a0c7972aa000ab10db9bb56))

## [0.5.7](https://github.com/tzuyi0817/PDF-signature/compare/v0.5.6...v0.5.7) (2026-02-24)

### Bug Fixes

- encrypted PDF files not opening ([4fb2848](https://github.com/tzuyi0817/PDF-signature/commit/4fb284852fe4f4fb1754765d863ee55d8cd65d54))

## [0.5.6](https://github.com/tzuyi0817/PDF-signature/compare/v0.5.5...v0.5.6) (2025-12-15)

### Features

- adjust the way PDF files are read for editing ([e987a9d](https://github.com/tzuyi0817/PDF-signature/commit/e987a9dc9d2dfbe9c33239547b98b5d51a57eeb0))

## [0.5.5](https://github.com/tzuyi0817/PDF-signature/compare/v0.5.4...v0.5.5) (2025-11-27)

### Bug Fixes

- download pdf page size ([4d75cf0](https://github.com/tzuyi0817/PDF-signature/commit/4d75cf082e44bc36e9c09125ab13a6b0a0e08b9b))
- download horizontal pdf judgment ([5333a54](https://github.com/tzuyi0817/PDF-signature/commit/5333a54af81ae2f98afa8db2c66deaa1b296a409))

## [0.5.4](https://github.com/tzuyi0817/PDF-signature/compare/v0.5.3...v0.5.4) (2025-11-21)

### Features

- adding describedby for control panel ([49149ad](https://github.com/tzuyi0817/PDF-signature/commit/49149adbc28b6723f1e2bf73e566c5f85ce72e59))

### Bug Fixes

- repeatedly rendering PDFs during screen resizing ([76190e5](https://github.com/tzuyi0817/PDF-signature/commit/76190e595f97e718246b1a9173c3763de3ddfe3b))

## [0.5.3](https://github.com/tzuyi0817/PDF-signature/compare/v0.5.2...v0.5.3) (2025-09-05)

### Features

- preload dynamic routes ([b15ce0b](https://github.com/tzuyi0817/PDF-signature/commit/b15ce0bec2658b5ca1e42b85e80f6ce2e6758a7d))

### Bug Fixes

- preload async components to avoid errors caused by old hashes ([d28d206](https://github.com/tzuyi0817/PDF-signature/commit/d28d20692684ae23aab034477bfc535fe4955863))

## [0.5.2](https://github.com/tzuyi0817/PDF-signature/compare/v0.5.1...v0.5.2) (2025-07-21)

### Features

- initial screen loading progress bar ([b66d90f](https://github.com/tzuyi0817/PDF-signature/commit/b66d90f891be659dee497f0b137c7b82883e235f))
- update browserslist ([c47550b](https://github.com/tzuyi0817/PDF-signature/commit/c47550b980028121f35911a682e5940bba26fbe6))
- add safe area to render content within the safe area boundaries of a device

### Bug Fixes

- calculation of pdf canvas width and height per page when scaling ([f61f13a](https://github.com/tzuyi0817/PDF-signature/commit/f61f13af5a29dc6b3b2f2440e794fcbd8101cefa))

## [0.5.1](https://github.com/tzuyi0817/PDF-signature/compare/v0.5.0...v0.5.1) (2025-05-06)

### Features

- add `autoprefixer` to automatically add prefixes suitable for each browser ([06831c5](https://github.com/tzuyi0817/PDF-signature/commit/06831c5015f094f20c2eeef7a4fd4c3064110f24))
- optimize header progress bar display ([fb62875](https://github.com/tzuyi0817/PDF-signature/commit/fb6287532787a6080837c7378531803d4ae4f7fa))

### Refactors

- `toast` component ([c0e2cb9](https://github.com/tzuyi0817/PDF-signature/commit/c0e2cb912cb0e9fe9546b663a65164884dc35a09))

### Bug Fixes

- width and height of pdf canvas when scaling ([f98ebd4](https://github.com/tzuyi0817/PDF-signature/commit/f98ebd4a2ab6d11d64a9849fd48fd08802a3fbdb))
- content layout is not centered ([619d1b5](https://github.com/tzuyi0817/PDF-signature/commit/619d1b57158e53018729b1b8939ae0897cf95c8a))

## [0.5.0](https://github.com/tzuyi0817/PDF-signature/compare/v0.4.4...v0.5.0) (2025-04-17)

### Features

- added the functions of copying and deleting signatures to the panel ([1e78270](https://github.com/tzuyi0817/PDF-signature/commit/1e78270d7f7db97e7ff1ed66563524eb3496706f))

## [0.4.4](https://github.com/tzuyi0817/PDF-signature/compare/v0.4.3...v0.4.4) (2025-04-15)

### Features

- optimize the automatic scrolling speed when dragging signatures to the edge of the canvas ([2eb55fc](https://github.com/tzuyi0817/PDF-signature/commit/2eb55fcedaa73557374f00622a380e355ede3550))

### Bug Fixes

- calculation of height and width of signatures after rotation ([4eaaacf](https://github.com/tzuyi0817/PDF-signature/commit/4eaaacfffad95c44a1d26d5b3d553985cab7920d))

## [0.4.3](https://github.com/tzuyi0817/PDF-signature/compare/v0.4.2...v0.4.3) (2025-04-10)

### Features

- adjust the offset passed in by drop ([c8d8119](https://github.com/tzuyi0817/PDF-signature/commit/c8d8119151dcf24cddd9d467877fdfa5e79a8819))
- canvas edge scrolling ([f774f75](https://github.com/tzuyi0817/PDF-signature/commit/f774f7551992e689daa1cc6bc622aa67458a2be6))

### Bug Fixes

- screen freezing due to reload canvas ([c2c5de7](https://github.com/tzuyi0817/PDF-signature/commit/c2c5de788242834f05595bb7e7b8a9a2c5725e30))

## [0.4.2](https://github.com/tzuyi0817/PDF-signature/compare/v0.4.1...v0.4.2) (2025-04-08)

### Features

- adjust the way to load multiple canvases ([02abf7d](https://github.com/tzuyi0817/PDF-signature/commit/02abf7d1a9dc077351b890a0df1ae02f215e023e))

### Bug Fixes

- language menu interaction on mobile ([a23b3c2](https://github.com/tzuyi0817/PDF-signature/commit/a23b3c21a3c8bd8134e27a931415cfea671c33b4))
- adjust the timing of clearing the canvas ([f958bd3](https://github.com/tzuyi0817/PDF-signature/commit/f958bd32479457bacf6f051374a3fb7534f4f7dc))

## [0.4.1](https://github.com/tzuyi0817/PDF-signature/compare/v0.4.0...v0.4.1) (2025-04-05)

### Refactors

- refactors CSS framework to `tailwindcss` v4

## [0.4.0](https://github.com/tzuyi0817/PDF-signature/compare/v0.3.5...v0.4.0) (2024-09-20)

### Features

- batch archive, delete and reduction files

### Refactors

- preload plugin ([2de6cd5](https://github.com/tzuyi0817/PDF-signature/commit/2de6cd50be81893812d2457e968494c22a40f8f4))

## [0.3.5](https://github.com/tzuyi0817/PDF-signature/compare/v0.3.4...v0.3.5) (2024-09-16)

### Features

- preload font ([eaa0922](https://github.com/tzuyi0817/PDF-signature/commit/eaa092243a1c55b4b733e5b823e8fe313a8a81af))
- loading screen ([0c092ed](https://github.com/tzuyi0817/PDF-signature/commit/0c092edf5300dd8cdfb6aff8309f49b7a4681513))

### Refactors

- optimize language popup interactive experience ([f8ada89](https://github.com/tzuyi0817/PDF-signature/commit/f8ada89a372422a7e5b673db48fa424846ce9535))
- global error handling ([2e400d6](https://github.com/tzuyi0817/PDF-signature/commit/2e400d610e2ac2884738c4d52821f67b20f5e716))

## [0.3.4](https://github.com/tzuyi0817/PDF-signature/compare/v0.3.3...v0.3.4) (2024-08-28)

### Refactors

- compress base64 image change to use browser-image-compression ([15b8921](https://github.com/tzuyi0817/PDF-signature/commit/15b8921e30ccaa688d67628a565ff32074598cbd))

## [0.3.3](https://github.com/tzuyi0817/PDF-signature/compare/v0.3.2...v0.3.3) (2024-08-22)

### Bug Fixes

- click on the popup make to close encryption popup ([3dbe776](https://github.com/tzuyi0817/PDF-signature/commit/3dbe7766f64e53c293ecaa4393894d2376b5f549))

## [0.3.2](https://github.com/tzuyi0817/PDF-signature/compare/v0.3.1...v0.3.2) (2024-07-08)

### Refactors

- use own component package combining `fabric` and `pdfjs-dist` ([@component-hook/pdf-canvas](https://www.npmjs.com/package/@component-hook/pdf-canvas))

## [0.3.1](https://github.com/tzuyi0817/PDF-signature/compare/v0.3.0...v0.3.1) (2024-06-17)

### Features

- custom text placed can be edited ([#22](https://github.com/tzuyi0817/PDF-signature/issues/22)) ([15039fb](https://github.com/tzuyi0817/PDF-signature/commit/15039fb2a4e67d5c784823feed18dab122a1bf3d))
- edit signed PDF ([1391470](https://github.com/tzuyi0817/PDF-signature/commit/1391470e7ba5c7404f5167665f8d3bc0baa546a4))

### Bug Fixes

- sign icon hover ([1ceebef](https://github.com/tzuyi0817/PDF-signature/commit/1ceebef160b2210647bee300f07aa3f59e5e93c8))
- catch global error ([c15cd7d](https://github.com/tzuyi0817/PDF-signature/commit/c15cd7dcdc5370f1678671cd1dcf6077b0ca371d))

## [0.3.0](https://github.com/tzuyi0817/PDF-signature/compare/v0.2.0...v0.3.0) (2024-05-21)

### Features

- support more languages

## [0.2.0](https://github.com/tzuyi0817/PDF-signature/compare/v0.1.0...v0.2.0) (2024-05-15)

### Features

- can open encrypted PDF files
- when download can set PDF passwords

### Bug Fixes

- step progress not shown problem
- #app scroll overflow hidden

### Other Changes

- eslint upgrade to flat pattern
- add MIT LICENSE

## [0.1.0](https://github.com/tzuyi0817/PDF-signature/compare/47fb312de1f7f8e54a0cb4cfad284e5879b61066...v0.1.0) (2024-04-12)

### Features

- complete basic PDF signature functions
- PDF file will be stored in the indexedDB on the local side
- change page transition
- support english and chinese language
- signature files and images are stored in localStorage
