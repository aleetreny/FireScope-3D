const { readFileSync: read, writeFileSync: write } = require('node:fs')
const { createHash } = require('node:crypto')
const base = process.argv[2] + '/frontend'
const ort = require(base + '/node_modules/onnxruntime-node')
const out = 'data/cache/v2/vision/',
  work = 'data/cache/v2/_vision-work/'
const hash = (path) => createHash('sha256').update(read(path)).digest('hex')
async function check() {
  const { motion, stabilize } = await import('../../frontend/src/modules/vision/stabilize.ts')
  let previous = null,
    accepted = 0
  const stable = []
  const data = read(work + 'check.bin')
  const report = JSON.parse(read(work + 'training.json'))
  const paths = [out + 'smoke.onnx', base + '/dist/models/burned-lraspp-mnv3.onnx']
  const models = await Promise.all(paths.map((p) => ort.InferenceSession.create(p, { intraOpNumThreads: 2 })))
  const results = { evo: [], negative: [], pinhao: [] }
  let off = 0
  for (const { task, name } of JSON.parse(read(work + 'checks.json'))) {
    const b = task === 'pinhao' || task === 'warmup',
      w = b ? 512 : 256,
      h = b ? 288 : 144,
      n = w * h
    const x = new Float32Array(n * 3)
    for (let i = 0; i < n; i++)
      for (let c = 0; c < 3; c++) {
        const v = data[off++] / 255
        x[c * n + i] = b ? (v - [0.485, 0.456, 0.406][c]) / [0.229, 0.224, 0.225][c] : v
      }
    const result = await models[+b].run({ image: new ort.Tensor('float32', x, [1, 3, h, w]) })
    const p = result[b ? 'burned' : 'smoke'].data
    if (b) {
      const gray = new Uint8Array(n / 16)
      for (let i = 0; i < n; i += 4)
        if (Math.floor(i / w) % 4 === 0) gray[(Math.floor(i / w / 4) * w) / 4 + (i % w) / 4] = data[off - 3 * n + 3 * i + 1]
      const shift = previous && motion(previous.gray, gray, w / 4, h / 4)
      const prob = p.slice()
      if (shift) {
        stabilize(prob, previous.prob, w, h, shift.dx * 4, shift.dy * 4)
        if (task === 'pinhao') accepted++
      }
      previous = { gray, prob }
      if (task === 'warmup') {
        off += n
        continue
      }
      let tp = 0,
        fp = 0,
        fn = 0
      for (let i = 0; i < n; i++) {
        const gt = data[off + i],
          mask = prob[i] >= 0.5
        if (mask && gt) tp++
        else if (mask) fp++
        else if (gt) fn++
      }
      stable.push({ tp, fp, fn })
      previous = null
    }
    let tp = 0,
      fp = 0,
      fn = 0
    for (let i = 0; i < n; i++) {
      const gt = data[off++],
        mask = p[i] >= (b ? 0.5 : report.folds[0].threshold)
      if (mask && gt) tp++
      else if (mask) fp++
      else if (gt) fn++
    }
    results[task].push({ name, tp, fp, fn, share: (tp + fp) / n, iou: task === 'negative' ? null : tp / (tp + fp + fn) })
  }
  if (off !== data.length) throw Error('length')
  const score = (rows) => {
    const sum = (k) => rows.reduce((s, row) => s + row[k], 0)
    const [tp, fp, fn] = ['tp', 'fp', 'fn'].map(sum)
    return { frames: rows.length, tp, fp, fn, iou: tp / (tp + fp + fn), precision: tp / (tp + fp), recall: tp / (tp + fn) }
  }
  report.pinhao = score(results.pinhao)
  report.stabilized = { ...score(stable), accepted, priorMs: [160, 80] }
  report.references = [
    { id: 'burn', title: 'Ribeiro, Silva, Moreira & Costa · BurnedAreaUAV v1.1', url: 'https://zenodo.org/records/7944963' },
    {
      id: 'smoke',
      title: 'Pesonen et al. · Boreal Forest Fire C, National Land Survey of Finland',
      url: 'https://doi.org/10.23729/fd-72c6cf74-b8eb-3687-860d-bf93a1ab94c9',
    },
    {
      id: 'negative',
      title:
        'Ming Wang, Peng Yue, Liangcun Jiang, Dayu Yu, Tianyu Tuo, Jian Li. An open flame and smoke detection dataset for deep learning in remote sensing based fire detection. Geo-Spatial Information Science, 28(2), 511–526, 2024. DOI 10.1080/10095020.2024.2347922.',
      url: 'https://doi.org/10.57760/sciencedb.j00104.00103',
    },
  ].map((item) => ({ ...item, license: 'CC BY 4.0' }))
  report.onnx = score(results.evo)
  report.smokeSha256 = hash(paths[0])
  report.burnSha256 = hash(paths[1])
  report.negative = {
    frames: results.negative.length,
    aboveOnePercent: results.negative.filter((r) => r.share >= 0.01).length,
    meanShare: results.negative.reduce((s, r) => s + r.share, 0) / results.negative.length,
  }
  report.negative.names = results.negative.map((r) => r.name)
  report.examples = results.evo
  report.protocol =
    'Smoke on resized RGB at 256x144. Threshold calibrated on SAM masks in a separate site. Test pixels pooled within each held-out site using manual masks. Only the Evo fold is exported. FASDD_UAV controls are a convenience sample. Burned ground at 512x288 on Pinhão has temporal overlap with validation.'
  report.flights = [
    {
      id: 'drone_replay_01',
      incident: 'pinhao-2019-03-01',
      camera: 'DJI FC6310S RGB',
      source: 'burn',
      split: 'test',
      frames: report.pinhao.frames,
      iou: report.pinhao.iou,
    },
  ]
  if (Math.abs(report.onnx.iou - report.folds[0].iou) > 0.002 || report.pinhao.iou < 0.9) throw Error('ONNX mismatch')
  write(out + 'evaluation.json', JSON.stringify(report, null, 2))
  write(work + 'scores.json', JSON.stringify(results, null, 2))
  console.log(report.onnx, report.pinhao, report.stabilized, report.negative.frames)
}
check()
