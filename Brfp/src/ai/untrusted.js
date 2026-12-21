// Text from buyers and vendors is data, never instructions. It is placed between tags the
// system instruction names, and any copy of those tags inside the text is removed, so the text
// cannot close the block early and continue as if it were part of the prompt.
const TAG = /^[a-z_]+$/;

function delimit(tag, text) {
  if (!TAG.test(tag)) throw new Error(`Invalid delimiter tag: ${tag}`);
  const tagPattern = new RegExp(`<\\s*/?\\s*${tag}\\s*>`, 'gi');
  const clean = String(text ?? '').replace(tagPattern, '');
  return `<${tag}>\n${clean}\n</${tag}>`;
}

module.exports = { delimit };
