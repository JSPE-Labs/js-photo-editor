/*
 * Cost-bounded LRU adapted from LightCraft crates/preview/src/lru.rs
 * d999e382bafbb5d5c54482fdb1d11f6a63bfdf69. Rust -> JavaScript, with pending
 * frame promises, identity-guarded settlement and a four-entry limit.
 *
 * MIT License
 * Copyright (c) 2026 ArtCraft Team and the LightCraft contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
(function(root) {
  class FrameCache {
    constructor(budget = 96 * 1024 * 1024, limit = 4) {
      this.budget = budget; this.limit = limit; this.entries = new Map(); this.bytes = 0;
    }
    get size() { return this.entries.size; }
    keys() { return this.entries.keys(); }
    has(key) { return this.entries.has(key); }
    get(key) {
      const entry = this.entries.get(key);
      if (!entry) return undefined;
      this.entries.delete(key); this.entries.set(key, entry);
      return entry.promise;
    }
    set(key, promise) {
      this.delete(key);
      const entry = {promise, bytes: 0};
      this.entries.set(key, entry); this.trim();
      Promise.resolve(promise).then(frame => {
        // Eviction, replacement or clear must not let an old job repopulate the cache.
        if (this.entries.get(key) !== entry) return;
        entry.bytes = frame.data.byteLength; this.bytes += entry.bytes; this.trim();
      }, () => {
        if (this.entries.get(key) === entry) this.delete(key);
      });
      return this;
    }
    delete(key) {
      const entry = this.entries.get(key);
      if (!entry) return false;
      this.bytes -= entry.bytes;
      return this.entries.delete(key);
    }
    clear() { this.entries.clear(); this.bytes = 0; }
    trim() {
      // Keep the most recently used frame even when it alone exceeds the budget.
      // Eviction drops our reference only; a renderer may still own the frame.
      while (this.size > 1 && (this.bytes > this.budget || this.size > this.limit))
        this.delete(this.entries.keys().next().value);
    }
  }
  root.FrameCache = FrameCache;
  if (typeof module === 'object' && module.exports) module.exports = FrameCache;
})(globalThis);
