"""Subset EB Garamond (OFL, google/fonts ofl/ebgaramond) for the hall theme: Latin + Cyrillic,
with real small caps (smcp, c2sc) and old-style figures kept. Run in the build pod next to the
downloaded EBGaramond[wght].ttf and EBGaramond-Italic[wght].ttf:
    uv run --with fonttools --with brotli python hack/part-fonts.py
Output goes to public/fonts/part/.
"""
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools import subset
U="U+0020-007E,U+00A0-00FF,U+0100-017F,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+0300-0301,U+0400-045F,U+0490-0491,U+2010-2027,U+2030,U+2039-203A,U+20AC,U+2116,U+2122,U+2212,U+266D-266F"
for src,out,rng in [("EBGaramond.ttf","eb-garamond-400.woff2",400),("EBGaramond.ttf","eb-garamond-500.woff2",500),("EBGaramond-Italic.ttf","eb-garamond-400-italic.woff2",400)]:
    f=TTFont(src)
    f=instancer.instantiateVariableFont(f,{"wght":rng},updateFontNames=False)
    import io;b=io.BytesIO();f.save(b);b.seek(0);f=TTFont(b)
    opts=subset.Options();opts.flavor="woff2";opts.layout_features=["kern","liga","clig","calt","smcp","c2sc","onum","lnum","pnum","locl","mark","mkmk","ccmp"];opts.name_IDs=["*"];opts.notdef_outline=True
    s=subset.Subsetter(opts);s.populate(unicodes=subset.parse_unicodes(U));s.subset(f)
    f.flavor="woff2";f.save(out);import os;print(out,os.path.getsize(out))
