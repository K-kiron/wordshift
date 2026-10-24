(function (root) {
  'use strict';
  const differ = root.WordShiftDiff || (typeof module !== 'undefined' && module.exports ? require('./diff.js') : null);

  function changes(before, after) {
    return differ.diff(before, after).flatMap((part, index) => part.type === 'equal' ? [] : [{ index, type: part.type, text: part.text }]);
  }

  function decide(before, after, index, decision) {
    if (decision !== 'accept' && decision !== 'reject') throw new TypeError('Review decision must be accept or reject.');
    const parts = differ.diff(before, after);
    if (!Number.isInteger(index) || index < 0 || index >= parts.length) throw new RangeError('Review change index is invalid or stale.');
    if (parts[index].type === 'equal') throw new RangeError('Review change index points to unchanged text.');
    let nextBefore = '', nextAfter = '', previousBefore = null, previousAfter = null;
    parts.forEach((part, position) => {
      let inBefore = part.type !== 'insert', inAfter = part.type !== 'delete';
      if (position === index) {
        if (decision === 'accept') inBefore = inAfter;
        else inAfter = inBefore;
      }
      // Independent replacement decisions can keep both first words; preserve their word boundary.
      const replacementBoundary = previous => previous && previous !== 'equal' && part.type !== 'equal' && previous !== part.type;
      if (inBefore) {
        nextBefore += (replacementBoundary(previousBefore) && /\S$/.test(nextBefore) && /^\S/.test(part.text) ? ' ' : '') + part.text;
        previousBefore = part.type;
      }
      if (inAfter) {
        nextAfter += (replacementBoundary(previousAfter) && /\S$/.test(nextAfter) && /^\S/.test(part.text) ? ' ' : '') + part.text;
        previousAfter = part.type;
      }
    });
    return { before: nextBefore, after: nextAfter };
  }

  const api = { changes, decide };
  root.WordShiftReview = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
