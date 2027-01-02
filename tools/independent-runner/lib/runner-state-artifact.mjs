import { execFileSync } from 'node:child_process';
export function extractCompletedState(archive, destination, completedRunConfirmed) {
  if (completedRunConfirmed !== true) throw new Error('completed_source_process_confirmation_required');
  const output = execFileSync('python3', ['-c', `import zipfile,sys,pathlib,stat,json
z=zipfile.ZipFile(sys.argv[1]); rows=z.infolist(); names=set(); omitted=[]
if len(rows)>3000 or sum(x.file_size for x in rows)>50*1024*1024: raise ValueError('state_artifact_size_limit')
for x in rows:
 p=pathlib.PurePosixPath(x.filename)
 if x.filename in names or p.is_absolute() or '..' in p.parts or '\\\\' in x.filename or stat.S_ISLNK(x.external_attr>>16): raise ValueError('unsafe_state_artifact_path')
 names.add(x.filename)
for x in rows:
 if {'.runner-lock','.controlled-recovery-lock'}.intersection(pathlib.PurePosixPath(x.filename).parts): omitted.append(x.filename); continue
 z.extract(x,sys.argv[2])
print(json.dumps({'omittedCompletedProcessLocks':omitted,'originalEvidenceUnchanged':True}))`, archive, destination], { encoding: 'utf8' });
  return JSON.parse(output);
}
