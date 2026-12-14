import { powerWindow } from './caseFormat'
import { COVER } from './map/raster'
import { usePanelText } from './panelText'
import type { Data } from './caseData'
import type { Locale } from '../contracts/atlasV2'

// WorldCover and CORINE are distinct classifications. Only translate display names.
const names: Record<string, [string, string]> = {
  Trees: ['Arbolado', 'Arvoredo'],
  Shrubland: ['Matorral', 'Matos'],
  Grassland: ['Pastizal', 'Prado'],
  Cropland: ['Cultivos', 'Culturas'],
  'Built-up': ['Zona construida', 'Zona construída'],
  'Bare or sparse': ['Suelo desnudo o con poca vegetación', 'Solo nu ou com pouca vegetação'],
  'Snow and ice': ['Nieve y hielo', 'Neve e gelo'],
  Water: ['Agua', 'Água'],
  'Herbaceous wetland': ['Humedal herbáceo', 'Zona húmida herbácea'],
  Mangroves: ['Manglar', 'Mangue'],
  'Moss and lichen': ['Musgos y líquenes', 'Musgos e líquenes'],
}

export function landName(name: string, locale: Locale) {
  return locale === 'en' ? name : names[name]?.[locale === 'es' ? 0 : 1] ?? name
}

export function LandKey() {
  const { t, locale } = usePanelText()
  return <div className="fa-land-key">
    <p>{t('Colores de WorldCover en 2021. El paisaje pudo cambiar antes o después del fuego.',
      'WorldCover colours for 2021. The landscape may have changed before or after the fire.',
      'Cores do WorldCover em 2021. A paisagem pode ter mudado antes ou depois do fogo.')}</p>
    <ul>{Object.values(COVER).map(([name, color]) =>
      <li key={name}><i style={{background:color}}/>{landName(name,locale)}</li>)}</ul>
  </div>
}

export function TimelineKey({data}: {data:Data}) {
  const { t } = usePanelText()
  const hours = powerWindow((data.end - data.start) / 3600000)
  return <details className="fa-read-time">
    <summary>{t('Cómo leer el tiempo y las gráficas', 'How to read the timeline and charts', 'Como ler o tempo e os gráficos')}</summary>
    <p>{t(
      'Pulsa reproducir y cambia la velocidad junto a las flechas. «Mapa a mapa» muestra un paso por segundo aunque las observaciones estén separadas por horas o días.',
      'Press play and choose a speed beside the arrows. “Map by map” shows one step per second even when observations are hours or days apart.',
      'Prima reproduzir e escolha a velocidade junto às setas. «Mapa a mapa» mostra um passo por segundo, mesmo quando passam horas ou dias entre observações.',
    )}</p>
    {data.delivered && <p>{t(
      'Captura ordena las imágenes por la hora de la foto. Entrega muestra los mapas según fueron llegando. Pueden llegar desordenados.',
      'Acquired orders images by the time they were taken. Delivered shows maps as they arrived, which may be out of order.',
      'Captura ordena as imagens pela hora da fotografia. Entrega mostra os mapas à medida que chegaram, por vezes fora de ordem.',
    )}</p>}
    <p>{t(
      'La primera gráfica muestra hectáreas en cada mapa. La segunda compara mapas consecutivos. Una bajada puede deberse a una corrección o a un cambio de cobertura. La curva no mide la velocidad del frente. Entre dos mapas no se conocen los límites del área quemada.',
      'The first chart shows hectares on each map. The second compares consecutive maps. A drop can reflect a correction or a change in coverage. The curve cannot tell you how fast flames moved. The area between observations can fall outside both estimates.',
      'O primeiro gráfico mostra hectares em cada mapa. O segundo compara mapas consecutivos. Uma descida pode refletir uma correção ou mudança de cobertura. A curva não mede a velocidade da frente. Entre dois mapas desconhecem-se os limites da área ardida.',
    )}</p>
    {data.hotspots.length > 0 && <p>{t(
      'La gráfica de potencia suma las lecturas de calor por intervalos de',
      'The fire power chart adds satellite readings in time windows of',
      'O gráfico de potência soma as leituras de calor em intervalos de',
    )} {hours} h. {t(
      'Un pico puede incluir varias detecciones. Cero detecciones no descarta fuego.',
      'A peak may include several detections. Zero detections cannot rule out fire.',
      'Um pico pode incluir várias deteções. Zero deteções não exclui fogo.',
    )}</p>}
    {!!data.signals?.length && <p>{t(
      'En la tercera gráfica, Detecciones cuenta los puntos de calor por día. Pico muestra la lectura más alta de ese día.',
      'In the third chart, Detections counts heat detections per day. Peak detection is the highest reading that day.',
      'No terceiro gráfico, Deteções conta os pontos de calor por dia. Pico mostra a leitura mais alta desse dia.',
    )}</p>}
    {!!data.context?.weather?.rows?.length && <p>{t(
      'Elige viento, humedad o temperatura en la tercera gráfica. ERA5 estima las condiciones de la zona, que pueden diferir de las de una ladera concreta.',
      'Choose wind, humidity or temperature in the third chart. ERA5 estimates conditions across an area. A particular slope may differ.',
      'Escolha vento, humidade ou temperatura no terceiro gráfico. O ERA5 estima as condições da zona, que podem diferir das de uma encosta.',
    )}</p>}
  </details>
}
