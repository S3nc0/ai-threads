// Reads the comments that Blend Viewer and Image Comment write: a note, and a picture of the boxed area.
const fs = require('fs'), path = require('path');
const LIMIT = 3.6e6, SIDE = 8000; // Larger pictures are refused by some of the AIs.

/** Returns {name, comment, text, image, note}. `comment` is what the user typed. */
function read(note, image) {
  const text = fs.readFileSync(note, 'utf8').slice(0, 30000), end = text.lastIndexOf('\n## Where\n'), start = text.indexOf('\n');
  const file = text.slice(end).match(/^- (?:File|Image): (.+)$/m)?.[1];
  return { note, image: image || null, text, comment: end > start && start > 0 ? text.slice(start, end).trim() : '', name: path.basename(file || note) };
}
/** What an AI is told about the comments. Paths inside the project become relative, so an AI finds them in its own copy. */
function describe(notes, project) {
  if (!notes?.length) return '';
  const roots = [project]; try { roots.push(fs.realpathSync(project)); } catch { }
  return notes.map(n => { let t = n.text.replace(/^- (?:Screenshot|Picture) of the boxed area: .*$/m, pictures([n]).length ? '- A picture of the boxed area is attached' : '- The picture of the boxed area is not available'); for (const r of roots) t = t.split(r + path.sep).join(''); return `The user marked a place in a file and wrote this comment about it. File paths are relative to the current folder:\n"""\n${t.trim()}\n"""`; }).join('\n\n');
}
function fits(f) {
  let fd; try { fd = fs.openSync(f, 'r'); if (fs.fstatSync(fd).size >= LIMIT) return false; const b = Buffer.alloc(24); return fs.readSync(fd, b, 0, 24, 0) < 24 || Math.max(b.readUInt32BE(16), b.readUInt32BE(20)) <= SIDE; }
  catch { return false; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function pictures(notes) { return (notes || []).map(n => n.image).filter(f => f && fits(f)); }
module.exports = { read, describe, pictures };
