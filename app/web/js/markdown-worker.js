// 与本地 Vditor 初始化同一版本的 Lute。仅负责预先计算即时渲染模式的 Markdown。
importScripts('../vendor/vditor/dist/js/lute/lute.min.js');
let engine;

function createEngine({markdown, emoji, emojiPath, inlineDigit}) {
  const lute = Lute.New();
  lute.PutEmojis(emoji);
  lute.SetEmojiSite(emojiPath);
  lute.SetHeadingAnchor(false);
  lute.SetInlineMathAllowDigitAfterOpenMarker(inlineDigit);
  lute.SetAutoSpace(markdown.autoSpace);
  lute.SetCallout(markdown.callout);
  lute.SetInlineMath(markdown.inlineMath);
  lute.SetToC(markdown.toc);
  lute.SetFootnotes(markdown.footnotes);
  lute.SetFixTermTypo(markdown.fixTermTypo);
  lute.SetVditorCodeBlockPreview(markdown.codeBlockPreview);
  lute.SetVditorMathBlockPreview(markdown.mathBlockPreview);
  lute.SetSanitize(markdown.sanitize);
  lute.SetChineseParagraphBeginningSpace(markdown.paragraphBeginningSpace);
  lute.SetRenderListStyle(markdown.listStyle);
  lute.SetLinkBase(markdown.linkBase);
  lute.SetLinkPrefix(markdown.linkPrefix);
  lute.SetMark(markdown.mark);
  lute.SetGFMAutoLink(markdown.gfmAutoLink);
  lute.SetSup(markdown.sup);
  lute.SetSub(markdown.sub);
  lute.SetVditorIR(true);
  lute.SetVditorWYSIWYG(false);
  lute.SetVditorSV(false);
  return lute;
}

self.onmessage = ({data}) => {
  if (data.options) engine = createEngine(data.options);
  else self.postMessage(engine.VditorIRDOM2Md(data.html));
};
