/* Job-local read-only lookup. Candidate dimensions are model references in mm. */
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {records,aliases} = JSON.parse(readFileSync(join(__dirname,'open-models.json'),'utf8'));
const modelIdPattern = /^[a-z0-9][a-z0-9-]{0,119}$/;
const kinds = new Set(['furniture','opening','ceiling']);
const searchOptions = new Set(['--kind','--type','--width','--depth']);

function normalized(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[-_\p{P}\s]+/gu,' ').trim();
}

function lookup(id) {
  if (!modelIdPattern.test(id)) return null;
  const canonical = Object.hasOwn(aliases,id) ? aliases[id] : id;
  return records.find(({candidate})=>candidate.modelId===canonical)?.candidate ?? null;
}

function search(query, {kind,type,width,depth}) {
  const term = normalized(query);
  const exact = lookup(query);
  const words = term ? term.split(' ') : [];
  const candidates = [];
  const hasRequestedSize = width !== undefined || depth !== undefined;
  for (const {candidate,labels,genericNames = []} of records) {
    if ((kind && candidate.kind!==kind) || (type && candidate.type!==type)) continue;
    const names = [candidate.modelId,candidate.name,candidate.en].map(normalized);
    const otherNames = [candidate.type,...labels].map(normalized);
    const tags = [...names,...otherNames];
    if (candidate!==exact && !words.every(word=>tags.some(tag=>tag.includes(word)))) continue;
    const typeQuery = type && hasRequestedSize && genericNames.some(name=>normalized(name)===term);
    let score = words.filter(word=>names.some(name=>name.includes(word))).length;
    if (candidate===exact) score = 100;
    else if (typeQuery) score = 0;
    else if (names.includes(term)) score = 10;
    const modelWidth = candidate.opening?.width ?? candidate.referenceSizeMm.width;
    const modelDepth = candidate.referenceSizeMm.depth;
    const fit = (width===undefined ? 0 : Math.abs(Math.log(modelWidth/width))) +
      (depth===undefined ? 0 : Math.abs(Math.log(modelDepth/depth)));
    candidates.push({candidate,score,fit});
  }
  return candidates.sort((a,b)=>b.score-a.score || a.fit-b.fit || a.candidate.modelId.localeCompare(b.candidate.modelId))
    .slice(0,6).map(({candidate})=>candidate);
}

function main(args) {
  const [command,query,...flags]=args;
  if (command==='get' && typeof query==='string' && !flags.length) return lookup(query.trim());
  if (command!=='search' || typeof query!=='string' || query.length>120 || flags.length%2) throw new Error();
  const options = {};
  for (let index=0;index<flags.length;index+=2) {
    const [flag,value]=flags.slice(index,index+2);
    if (!searchOptions.has(flag) || Object.hasOwn(options,flag.slice(2))) throw new Error();
    options[flag.slice(2)] = value;
  }
  if (options.kind!==undefined && !kinds.has(options.kind)) throw new Error();
  if (options.type!==undefined && !/^[a-z][a-z0-9-]{0,31}$/.test(options.type)) throw new Error();
  for (const key of ['width','depth']) {
    if (options[key]===undefined) continue;
    const size=Number(options[key]);
    if (!Number.isFinite(size) || size<=0 || size>100000) throw new Error();
    options[key]=size;
  }
  if (!normalized(query) && !options.type && !options.kind) return [];
  return search(query.trim(),options);
}

try {
  const result = main(process.argv.slice(2));
  process.stdout.write(JSON.stringify(result)+'\n');
} catch {
  process.stderr.write('用法  node .recognition/open-models.cjs get <模型ID>\n      node .recognition/open-models.cjs search <关键词> [--kind furniture|opening|ceiling] [--type 分类] [--width 毫米] [--depth 毫米]\n');
  process.exitCode = 2;
}
