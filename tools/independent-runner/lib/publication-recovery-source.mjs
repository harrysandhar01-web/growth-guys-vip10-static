import fs from 'node:fs';
import path from 'node:path';
export function exactCommittedAutomatedEvent(current, pkg) {
  return current.code === pkg.code && current.run_type === 'automated' && current.evidence_event_key === pkg.event_key && current.observed_at === pkg.observed_at && current.evidence_sha256 === pkg.original_screenshot?.sha256;
}
// Never rewrite existing files, including private originals. A collision must be byte-identical.
export function retainOriginalTree(source, destination) {
  const stat = fs.lstatSync(source);
  if (stat.isSymbolicLink()) throw Error('original_tree_symlink_forbidden');
  if (stat.isDirectory()) {
    if (fs.existsSync(destination) && !fs.lstatSync(destination).isDirectory()) throw Error('original_tree_collision');
    fs.mkdirSync(destination, { recursive: true });
    for (const name of fs.readdirSync(source)) retainOriginalTree(path.join(source, name), path.join(destination, name));
  } else {
    if (!stat.isFile()) throw Error('original_regular_file_required');
    if (fs.existsSync(destination)) {
      if (!fs.lstatSync(destination).isFile() || fs.lstatSync(destination).isSymbolicLink() || !fs.readFileSync(source).equals(fs.readFileSync(destination))) throw Error('original_tree_collision');
    } else {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
      fs.utimesSync(destination, stat.atime, stat.mtime);
    }
  }
}
