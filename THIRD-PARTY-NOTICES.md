# Third-party software

Sawarni's own code (`server.js`, the launchers, and `source/src/`) is under the MIT license in [LICENSE](LICENSE).

The prebuilt app in `app/` bundles the open-source projects below. Each keeps its own license and copyright;
the full license texts are in each project's repository and npm package.

| Project | License | Source |
|---|---|---|
| Excalidraw (`@excalidraw/excalidraw` 0.18) | MIT, Copyright (c) 2020 Excalidraw | https://github.com/excalidraw/excalidraw |
| mermaid-to-excalidraw (`@excalidraw/mermaid-to-excalidraw`) | MIT | https://github.com/excalidraw/mermaid-to-excalidraw |
| dagre (`@dagrejs/dagre`, automatic layout) | MIT | https://github.com/dagrejs/dagre |
| Mermaid | MIT | https://github.com/mermaid-js/mermaid |
| React, React DOM | MIT, Copyright (c) Meta Platforms, Inc. and affiliates | https://github.com/facebook/react |

These packages have dependencies of their own (for example d3, dagre, cytoscape, KaTeX, DOMPurify, pica),
which are under permissive licenses (MIT, ISC, BSD, Apache-2.0). Run `npm install` in `source/`
and see `node_modules/<package>/LICENSE` for the complete list.

## Fonts

`app/fonts/` contains the fonts shipped with Excalidraw: Excalifont, Virgil, Assistant, Cascadia Code,
Comic Shanns, Liberation Sans, Lilita One, Nunito and Xiaolai. They are distributed under the
SIL Open Font License 1.1, except Comic Shanns (MIT). See https://github.com/excalidraw/excalidraw
for their copyright notices.

Sawarni is an independent project and is not affiliated with or endorsed by Excalidraw.
