// Upsert one locally generated XML record by exact identity. Keep all other
// dated entries byte-for-byte, including similar URLs on different dates.
function updateRecord(xml, blockName, identityName, identity, replacement, anchor, prepend = false) {
  if (!xml.includes(anchor)) throw new Error('unsupported_' + blockName + '_xml');
  const block = new RegExp('<' + blockName + '(?:\\s[^>]*)?>[\\s\\S]*?</' + blockName + '>', 'g');
  const key = new RegExp('<' + identityName + '(?:\\s[^>]*)?>\\s*([^<]+?)\\s*</' + identityName + '>');
  let found = false;
  const cleaned = xml.replace(block, value => {
    if (key.exec(value)?.[1] !== identity) return value;
    if (found) return '';
    found = true;
    return replacement ?? value;
  });
  if (found || replacement == null) return cleaned;
  return cleaned.replace(anchor, () => prepend ? anchor + replacement : replacement + anchor);
}

export const updateRssRecord = (xml, identity, replacement) =>
  updateRecord(xml, 'item', 'guid', identity, replacement, '<channel>', true);

export const updateSitemapRecord = (xml, identity, replacement) =>
  updateRecord(xml, 'url', 'loc', identity, replacement, '</urlset>');
