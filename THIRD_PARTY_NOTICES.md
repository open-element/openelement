# Third-Party Notices

OpenElement is MIT-licensed (see [LICENSE](./LICENSE)). This file records the
third-party components redistributed with the repository's distribution
artifacts.

First-party assets (OpenElement brand SVGs, the package-graph illustration and
the site scripts in `www/beta3/public`) are OpenElement project content under
the repository LICENSE, not third-party works.

The Beta 3 docs site adds no third-party highlighter code to its pages: its
documentation adapter passes already-escaped code through Oros, so pages carry
first-party markup only. The legacy vendored Prism runtime and the old site's
Shiki integration were removed with the Beta 2 site implementation.

## License texts

The repository's first-party brand and site assets are distributed under the
MIT license; the canonical MIT text follows.

```text
MIT LICENSE

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Package-level notices

Dependencies redistributed inside a published package carry their notices in
that package (a tarball cannot reach repository-root files). No package
currently redistributes third-party work inline: `@openelement/ui` retired its
inline token redistribution in #1504, and its packed-artifact scan fails closed
if those upstream markers reappear in the tarball.

## Fonts

The Beta 3 site self-hosts two variable fonts: Inter (wght 100-900), served
from
[`www/beta3/public/assets/inter.woff2`](./www/beta3/public/assets/inter.woff2),
and JetBrains Mono (wght 100-800), served from
[`www/beta3/public/assets/jetbrains-mono.woff2`](./www/beta3/public/assets/jetbrains-mono.woff2).
Both are declared by `@font-face` in `www/beta3/app/styles/site.css`. No font
request leaves the site's origin, and `www/package.json` carries no fontsource
dependency. Each font's copyright and SIL OFL 1.1 license text ship beside its
asset in
[`www/beta3/public/assets/inter-LICENSE.txt`](./www/beta3/public/assets/inter-LICENSE.txt)
and
[`www/beta3/public/assets/jetbrains-mono-LICENSE.txt`](./www/beta3/public/assets/jetbrains-mono-LICENSE.txt).

| Font | Source | Copyright |
| --- | --- | --- |
| Inter Variable (`wght` 100-900) | `www/beta3/public/assets/inter.woff2` | Copyright 2016 The Inter Project Authors |
| JetBrains Mono (`wght` 100-800) | `www/beta3/public/assets/jetbrains-mono.woff2` | Copyright 2020 The JetBrains Mono Project Authors |

Both fonts are licensed under the SIL Open Font License 1.1. The copyright
notices from the shipped license files follow, then the shared license text.

**Inter** (`www/beta3/public/assets/inter-LICENSE.txt`):

```text
Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) Inter-Italic[opsz,wght].ttf: Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL
```

**JetBrains Mono** (`www/beta3/public/assets/jetbrains-mono-LICENSE.txt`):

```text
Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) JetBrainsMono-Italic[wght].ttf: Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL
```

The shared SIL Open Font License 1.1 text follows.

```text
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
