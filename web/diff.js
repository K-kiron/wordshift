(function (root) {
  'use strict';

  function diff(before, after) {
    if (typeof before !== 'string' || typeof after !== 'string') throw new TypeError('Diff inputs must be strings.');
    if (before === after) return before ? [{ type: 'equal', text: before }] : [];
    const left = before.match(/\s|\S+/gu) || [];
    const right = after.match(/\s|\S+/gu) || [];
    const result = [];
    const append = (type, text) => {
      if (!text) return;
      const last = result[result.length - 1];
      if (last && last.type === type) last.text += text;
      else result.push({ type, text });
    };
    let start = 0;
    while (start < left.length && start < right.length && left[start] === right[start]) start++;
    let leftEnd = left.length, rightEnd = right.length;
    while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
      leftEnd--;
      rightEnd--;
    }
    append('equal', left.slice(0, start).join(''));
    const rows = leftEnd - start, columns = rightEnd - start;
    if (!rows || !columns || (rows + 1) * (columns + 1) > 250000) {
      // shortcut: large changed middles use coarse edits; upgrade if long-document fine diffs become necessary.
      append('delete', left.slice(start, leftEnd).join(''));
      append('insert', right.slice(start, rightEnd).join(''));
    } else {
      const width = columns + 1;
      const lengths = new Uint32Array((rows + 1) * width);
      for (let i = rows - 1; i >= 0; i--) {
        for (let j = columns - 1; j >= 0; j--) {
          lengths[i * width + j] = left[start + i] === right[start + j]
            ? 1 + lengths[(i + 1) * width + j + 1]
            : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
        }
      }
      let i = 0, j = 0;
      while (i < rows && j < columns) {
        if (left[start + i] === right[start + j]) {
          append('equal', left[start + i]);
          i++;
          j++;
        } else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) {
          append('delete', left[start + i++]);
        } else {
          append('insert', right[start + j++]);
        }
      }
      append('delete', left.slice(start + i, leftEnd).join(''));
      append('insert', right.slice(start + j, rightEnd).join(''));
    }
    append('equal', left.slice(leftEnd).join(''));
    const grouped = [];
    for (let index = 0; index < result.length;) {
      if (result[index].type === 'equal') {
        grouped.push(result[index++]);
        continue;
      }
      let removed = '', added = '';
      // Whitespace alone should not split a contiguous phrase replacement into separate review markers.
      while (index < result.length) {
        const part = result[index];
        if (part.type === 'equal') {
          if (!/^\s+$/.test(part.text) || index === result.length - 1) break;
          removed += part.text;
          added += part.text;
        } else if (part.type === 'delete') removed += part.text;
        else added += part.text;
        index++;
      }
      if (removed) grouped.push({ type: 'delete', text: removed });
      if (added) grouped.push({ type: 'insert', text: added });
    }
    return grouped;
  }

  const api = { diff };
  root.WordShiftDiff = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
