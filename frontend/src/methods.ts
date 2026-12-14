import '@fontsource/jetbrains-mono/400.css';
import './methods.css'
import { userGuide } from './guide'
import { translate } from './i18n/field'

// Keep deep links, scientific references and the original English text usable
// even with JavaScript disabled. This page never loads the map or its workers.
const query = new URLSearchParams(location.search)
const language = query.get('lang')
const locale = language === 'es' || language === 'pt' ? language : 'en'
const t = translate(locale)
const inRecord = query.has('case') || query.has('incident')
const back = inRecord
  ? t('Volver al incendio', 'Back to this fire', 'Voltar ao incêndio')
  : t('Volver al atlas', 'Back to the atlas', 'Voltar ao atlas')
const header = document.querySelector<HTMLElement>('.mh')!
header.lang = locale
for (const a of document.querySelectorAll<HTMLAnchorElement>('.back,.mf a[href="./"]')) {
  a.href = './' + location.search
  a.textContent = '← ' + back
  a.lang = locale
}
const title = t('Guía de uso', 'User guide', 'Guia de utilização')
document.title = 'Fireline Atlas · ' + title
header.querySelector('h1')!.textContent = title
header.querySelector('.lede')!.textContent = t(
  'Para interpretar un incendio, empieza por la fecha del mapa, la superficie medida y la fuente de cada dato.',
  'Start with the map date, the area measured and the source behind each observation.',
  'Para interpretar um incêndio, comece pela data do mapa, a área medida e a fonte de cada dado.',
)
const guide = document.createElement('dl')
guide.className = 'reading'
const entries = [
  [
    t('¿Cuándo ardió?', 'When did it burn?', 'Quando ardeu?'),
    t(
      'La fecha de una imagen indica cuándo se observó el terreno. Un mapa puede publicarse días después. Un único contorno no revela la hora de inicio ni el avance de las llamas.',
      'An image dates the observation. The map may be published days later. A single outline cannot tell you when the fire started or how the flames moved.',
      'A data da imagem indica quando o terreno foi observado. O mapa pode ser publicado dias depois. Um único contorno não revela a hora de início nem o avanço das chamas.',
    ),
  ],
  [
    t('¿Qué área cubrió?', 'How big was it?', 'Que área cobriu?'),
    t(
      'Una hectárea (ha) equivale a un cuadrado de 100 m de lado. El área calculada a partir del contorno puede diferir de la cifra publicada por redondeos o revisiones. Dos registros cercanos pueden describir el mismo incendio.',
      'One hectare (ha) is a square 100 m on each side. Rounding or revisions can make the published area differ from the area measured inside the outline. Nearby records may describe the same fire.',
      'Um hectare (ha) equivale a um quadrado de 100 m de lado. Arredondamentos ou revisões podem explicar diferenças entre a área do contorno e a publicada. Registos próximos podem descrever o mesmo incêndio.',
    ),
  ],
  [
    t('¿Qué significan los puntos?', 'What do the points mean?', 'O que significam os pontos?'),
    t(
      'FIRMS recoge el calor detectado por satélites de la NASA. Cada punto puede tener otro origen. Las nubes o el intervalo entre pasadas pueden ocultar un incendio. Las llamas dibujadas son una ilustración.',
      'NASA FIRMS records heat detected by satellite. A point may have another cause. Clouds or gaps between passes can hide a fire. Drawn flames are illustrations.',
      'O FIRMS reúne deteções de calor por satélite da NASA. Cada ponto pode ter outra origem. Nuvens ou intervalos entre passagens podem ocultar um incêndio. As chamas desenhadas são ilustrativas.',
    ),
  ],
  [
    t('¿Qué parte se puede comparar?', 'How much can I compare?', 'Que parte é comparável?'),
    t(
      'Una foto puede cubrir el mapa entero. Para comparar dos fotos del estudio, divide los píxeles válidos en ambas fechas por todos los del contorno final. El CSV incluye ambos recuentos y la máscara aplicada. El porcentaje mide píxeles y solo aproxima la fracción de superficie.',
      'One photo may cover the whole map. For a study pair, divide the pixels valid on both dates by all pixels inside the final outline. The CSV gives both counts and the mask rule. The share of pixels only approximates the share of land area.',
      'Uma fotografia pode cobrir o mapa inteiro. Para comparar duas fotos do estudo, divida os píxeis válidos nas duas datas por todos os do perímetro final. O CSV indica as duas contagens e a máscara usada. A percentagem de píxeis apenas aproxima a fração da área.',
    ),
  ],
  [
    t('¿Cómo lo compruebo?', 'How do I check?', 'Como confirmar?'),
    t(
      'Abre el expediente del incendio para consultar la fuente, las fechas y los límites de cada medición. La fotografía de fondo puede pertenecer a otro año. Para comparar imágenes, comprueba primero sus fechas.',
      'Open the case file to check sources, dates and limits for each measurement. Background photography can be from another year. Check the dates before comparing images.',
      'Consulte no dossiê do incêndio a fonte, as datas e os limites de cada medição. A fotografia de fundo pode ser de outro ano. Confira as datas antes de comparar imagens.',
    ),
  ],
]
for (const [question, answer] of entries) {
  const dt = document.createElement('dt'),
    dd = document.createElement('dd')
  dt.textContent = question
  dd.textContent = answer
  guide.append(dt, dd)
}
const toc = header.querySelector('nav')!
const topics: Record<string, string> = {
  atlas: 'Atlas',
  lab: t('Datos y capas', 'Evidence layers', 'Dados e camadas'),
  similarity: t('Comparar incendios', 'Comparing records', 'Comparar incêndios'),
  provenance: t('Origen de los datos', 'Provenance', 'Origem dos dados'),
  larouco: 'Larouco',
  pinhao: 'Pinhão',
  ai: t('Análisis de vídeo', 'Video analysis', 'Análise de vídeo'),
  reproduce: t('Reproducir el estudio', 'Reproduce', 'Reproduzir o estudo'),
  sources: t('Fuentes y licencias', 'Sources and licences', 'Fontes e licenças'),
}
const index = document.createElement('h2')
index.textContent = t('Documentación técnica en inglés', 'Technical documentation', 'Documentação técnica em inglês')
index.id = 'methods'
guide.id = 'reading'
const reading = document.createElement('div')
reading.lang = locale
reading.append(guide, index, toc)
document.querySelector('main')!.prepend(userGuide(locale), reading)
const jump = document.createElement('a')
jump.href = '#methods'
jump.textContent = t('Métodos y fuentes ↓','Methods and sources ↓','Métodos e fontes ↓')
const basics = document.createElement('a')
basics.href = '#reading'
basics.textContent = t('Cómo leer los datos ↓','Reading the data ↓','Como ler os dados ↓')
header.append(basics, ' · ', jump)
toc.setAttribute('aria-label', index.textContent)
for (const a of toc.querySelectorAll('a')) a.textContent = topics[a.hash.slice(1)] ?? a.textContent
