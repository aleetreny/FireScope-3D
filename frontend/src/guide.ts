import type { Locale } from './contracts/atlasV2'
import { translate } from './i18n/field'
import './guide.css'

// Each lesson has a question, ordered actions and a reading of the result.
// Keep examples separate from the visitor's own case, filters and time.
type Lesson = [question: string, step: string, ...rest: string[]]
export function userGuide(locale: Locale) {
  const t = translate(locale)
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '') {
    const el = document.createElement(tag)
    el.textContent = text
    return el
  }
  const section = element('section')
  section.className = section.id = 'guide'
  section.lang = locale
  const nav = element('nav')
  const title = t('¿Qué quieres hacer?', 'What would you like to do?', 'O que quer fazer?')
  nav.setAttribute('aria-label', title)
  section.append(element('h2', title), element('p', t(
    'Elige un tema y abre una pregunta. Los ejemplos se abren en otra pestaña para que conserves tu mapa.',
    'Pick a topic and open a question. Examples open in a new tab so you can keep your map.',
    'Escolha um tema e abra uma pergunta. Os exemplos abrem noutro separador para manter o seu mapa.')), nav)
  function group(id: string, name: string) {
    const box = element('div')
    box.id = 'guide-' + id
    box.className = 'guide-group'
    const link = element('a', name)
    link.href = '#' + box.id
    nav.append(link)
    const heading = element('h3', name)
    const up = element('a', t('Índice ↑','Index ↑','Índice ↑'))
    up.href = '#guide'
    heading.append(up)
    box.append(heading)
    section.append(box)
    return (es: Lesson, en: Lesson, pt: Lesson, example?: string) => {
      const [question, ...steps] = { es, en, pt }[locale]
      const details = element('details')
      const list = element('ol')
      const note = steps.pop()
      for (const step of steps) list.append(element('li', step))
      details.append(element('summary', question), list, element('p', note))
      if (example) {
        const a = element('a', t('Probar este ejemplo', 'Try this example', 'Experimentar este exemplo'))
        a.href = './?' + example + '&lang=' + locale
        a.target = '_blank'
        a.rel = 'noopener'
        details.append(a)
      }
      box.append(details)
    }
  }
  const start = group('start', t('Primeros pasos','Getting started','Primeiros passos'))
  start(
    ['¿Cómo encuentro un incendio?','Busca una localidad o acerca el globo pulsando un grupo de puntos.','Filtra por año, país y superficie. Selecciona una fila o punto y abre su ficha.','Si faltan resultados, quita filtros y activa otros archivos. Un mismo incendio puede tener varias fichas.'],
    ['How do I find a fire?','Search for a place or zoom in by tapping a cluster.','Filter by year, country and area. Select a row or point and open its record.','If results are missing, clear filters and enable more archives. Several records may describe one fire.'],
    ['Como encontro um incêndio?','Pesquise um lugar ou aproxime o globo tocando num grupo de pontos.','Filtre por ano, país e área. Selecione uma linha ou ponto e abra a ficha.','Se faltarem resultados, limpe os filtros e ative outros arquivos. Vários registos podem descrever o mesmo incêndio.'],
    'q=Camacha')
  start(
    ['¿Por dónde empiezo en la ficha?','Lee el nombre, la fecha y el tipo de mapa. En móvil abre Capas y detalles. Busca Explora este incendio.','Abre Consultar el expediente para ver la superficie y su fuente. Prueba Preguntar por este fuego y elige una pregunta sugerida.','Las herramientas dependen de los datos. Con un único perímetro puedes medir la zona, pero se desconoce el recorrido del fuego.'],
    ['Where do I start in a record?','Read the name, date and map type. On a phone open Layers & details. Find Explore this fire.','Open Read the case file for the area and source. Try Ask about this fire and pick a suggested question.','Tools depend on the data. With a single outline you can measure the area but the path of the fire is unknown.'],
    ['Por onde começo na ficha?','Leia o nome, a data e o tipo de mapa. No telemóvel abra Camadas e detalhes. Procure Explore este incêndio.','Abra Consultar o dossiê para ver a área e a fonte. Em Perguntar pelo incêndio escolha uma pergunta sugerida.','As ferramentas dependem dos dados. Com um só perímetro pode medir a área mas desconhece-se o percurso do fogo.'],
    'case=effis-216098')
  const layers = group('map',t('Mapa y capas','Map and layers','Mapa e camadas'))
  layers(
    ['¿Cómo reconozco el lugar?','Elige 2D y pulsa la brújula para orientar el norte arriba. Aleja el mapa y activa los nombres en Capas.','Alterna Mapa y Satélite. Cierra cualquier imagen superpuesta para ver el fondo. Centrar incendio recupera el encuadre.','La fecha del fondo indica cuándo se fotografió el terreno. Si falla la ortofoto, comprueba qué mosaico la sustituye.'],
    ['How do I locate the site?','Choose 2D and tap the compass for north up. Zoom out and enable labels in Layers.','Switch between Map and Satellite. Close overlaid images to see the base. Centre the fire to restore framing.','The background date tells you when the land was photographed. If aerial imagery fails, check which mosaic replaces it.'],
    ['Como me oriento?','Escolha 2D e toque na bússola para pôr o norte em cima. Afaste o mapa e ative os nomes em Camadas.','Alterne Mapa e Satélite. Feche as imagens sobrepostas para ver o fundo. Centre o incêndio para recuperar a vista.','A data do fundo indica quando o terreno foi fotografado. Se a ortofoto falhar, confira o mosaico de substituição.'])
  layers(
    ['¿Cómo leo el relieve y hago un vuelo?','Activa Relieve y pasa a 3D. Ajusta la altura a 1× para ver las proporciones reales.','Pulsa Vuelo virtual 3D. Pausa y usa las flechas para cambiar de vista. Sal del vuelo para volver a medir.','La cámara recorre un modelo del terreno. Aumentar la altura exagera las pendientes sin mejorar la resolución.'],
    ['How do I explore terrain and fly?','Enable terrain and switch to 3D. Set height to 1× for true proportions.','Open Virtual 3D flight. Pause and use the arrows to switch views. Exit flight to measure again.','The camera moves through a terrain model. Exaggeration makes slopes look steeper without adding detail.'],
    ['Como exploro o relevo e faço um voo?','Ative Relevo e passe para 3D. Use 1× para ver as proporções reais.','Abra Voo virtual 3D. Faça pausa e use as setas para mudar de vista. Saia do voo para medir.','A câmara percorre um modelo do terreno. O exagero acentua os declives sem melhorar a resolução.'])
  layers(
    ['¿Qué muestran los colores, puntos y llamas?','En Capas deja solo el contorno y añade una capa cada vez. Ajusta su opacidad y lee la leyenda.','Activa las detecciones FIRMS y apaga las llamas para distinguir el calor observado del dibujo.','Un punto indica calor durante una pasada. La potencia en MW no indica la velocidad del frente. Las llamas son ilustrativas.'],
    ['What do colours, points and flames mean?','In Layers leave the outline on and add one layer at a time. Adjust opacity and read the key.','Enable FIRMS detections and switch flames off to isolate measured heat.','A point marks heat on a satellite pass. Power in MW cannot tell you spread speed. Flames are illustrative.'],
    ['O que significam cores, pontos e chamas?','Em Camadas deixe o perímetro e adicione uma camada de cada vez. Ajuste a opacidade e leia a legenda.','Ative as deteções FIRMS e desligue as chamas para distinguir o calor observado do desenho.','Um ponto indica calor numa passagem. A potência em MW não indica velocidade de propagação. As chamas são ilustrativas.'])
  const time = group('time',t('Cronología','Timeline','Cronologia'))
  time(
    ['¿Qué se veía a una hora concreta?','Pulsa reproducir y ajusta la velocidad. Pausa y abre el selector de mapa para elegir fecha y hora en UTC.','Comprueba la hora del mapa mostrado. Usa anterior y siguiente para ver cuánto tiempo separa las observaciones.','Entre dos mapas se conserva el último disponible. La superficie real en ese intervalo puede quedar fuera de ambas estimaciones.'],
    ['What was visible at a given time?','Press play and adjust speed. Pause and open the map selector to choose a date and time in UTC.','Check the timestamp on the displayed map. Use previous and next to see the observation gap.','The last available map stays visible between observations. Actual area may fall outside both estimates.'],
    ['O que se via a uma dada hora?','Inicie a reprodução e ajuste a velocidade. Faça pausa e escolha data e hora UTC no seletor de mapa.','Confira a hora do mapa visível. Use anterior e seguinte para ver o intervalo entre observações.','Entre observações mantém-se o último mapa disponível. A área real pode ficar fora das duas estimativas.'],
    'case=pt-047&time=2018-08-05T12:00:00Z')
  time(
    ['¿Cuándo cambió más la superficie?','En Análisis compara los mapas consecutivos. Abre los hitos y elige el mayor aumento.','Contrasta la gráfica de superficie con las detecciones y el viento a esa hora.','Las revisiones y la cobertura también cambian el área. El tiempo de ERA5 es una reconstrucción y la coincidencia no prueba causalidad.'],
    ['When did the area change most?','Compare consecutive maps in Analysis. Open Key events and pick the largest increase.','Check the area chart against heat detections and wind at that time.','Revisions and coverage affect area. ERA5 reconstructs weather and coincidence alone cannot prove cause.'],
    ['Quando variou mais a área?','Compare mapas consecutivos em Análise. Abra os eventos e escolha o maior aumento.','Compare o gráfico de área com as deteções e o vento nessa hora.','Revisões e cobertura alteram a área. O ERA5 reconstrói o tempo e a coincidência não prova causalidade.'],
    'case=gofer-2020-glass&step=30&render=measured')
  time(
    ['¿Qué mapas había entregado Copernicus?','Abre Comparar mapas de Copernicus desde el atlas o ¿Cuándo llegó el mapa? en una ficha vinculada. Elige zona y hora de corte.','Alterna captura y entrega. Compara la superficie y las celdas evaluadas en ambos mapas.','La entrega corresponde a esa versión. Su publicación pudo ser posterior. La zona completa puede incluir varios fuegos y diferir del recorte de la ficha.'],
    ['Which maps had Copernicus delivered?','Open Compare Copernicus maps in the atlas or When did maps arrive? in a linked record. Choose an area and cutoff.','Switch between acquisition and delivery. Compare area and cells assessed in both maps.','Delivery refers to that version. Publication may be later. The full zone may include several fires and differ from the record window.'],
    ['Que mapas tinha o Copernicus entregue?','Abra Comparar mapas do Copernicus no atlas ou Quando chegou o mapa? numa ficha associada. Escolha zona e hora de corte.','Alterne captura e entrega. Compare a área e as células avaliadas nos dois mapas.','A entrega refere-se a essa versão. A publicação pode ser posterior. A zona pode incluir vários fogos e diferir do recorte da ficha.'],
    'case=ourense&tool=twoClocks&cutoff=2025-08-26T22:30:00Z')
  time(
    ['¿Hacía más calor de lo habitual?','En Consultar el expediente abre Tiempo antes y después. Elige Antes o Después, el número de días y los años de referencia.','Compara el rombo con la mediana y abre Comparar año a año. Descarga Clima diario para revisar los días disponibles.','La temperatura y la lluvia se estiman para la región. Comprueba las fechas de la ficha antes de atribuir el periodo al incendio.'],
    ['Was it unusually hot?','In the case file open Weather before and after. Select Before or After, the number of days and reference years.','Compare the diamond with the median. Open Compare by year or download Daily weather to check available days.','Temperature and rain are regional estimates. Check record dates before relating the period to the fire.'],
    ['Fez mais calor do que o habitual?','No dossiê abra Tempo antes e depois. Escolha Antes ou Depois, dias e anos de referência.','Compare o losango com a mediana. Abra Comparar ano a ano ou descarregue Clima diário para rever os dias disponíveis.','Temperatura e chuva são estimativas regionais. Confira as datas da ficha antes de relacionar o período com o fogo.'],
    'case=effis-216098&tool=dossier')
  const measure = group('measure',t('Medir en el mapa','Measure on the map','Medir no mapa'))
  measure(
    ['¿Cómo dibujo, corrijo y guardo una medida?','En Medir en el mapa elige el instrumento y pulsa el botón de dibujo. Marca puntos en el mapa. Para cerrar una zona toca el primer vértice.','Arrastra un punto para moverlo o selecciónalo en la lista para corregir sus coordenadas. Deshacer revierte el último cambio.','Termina el dibujo, dale un nombre y pulsa Guardar aquí. Descarga el JSON para conservar una copia fuera del navegador.'],
    ['How do I draw, correct and save a measurement?','In Measure on the map choose an instrument and start drawing. Tap points on the map. Tap the first corner to close an area.','Drag a point or select it in the list to correct its coordinates. Undo reverses the last edit.','Finish the drawing, name it and press Save here. Download JSON for a copy outside the browser.'],
    ['Como desenho, corrijo e guardo uma medição?','Em Medir no mapa escolha o instrumento e inicie o desenho. Marque pontos no mapa. Toque no primeiro vértice para fechar uma zona.','Arraste um ponto ou selecione-o na lista para corrigir as coordenadas. Desfazer anula a última alteração.','Conclua o desenho, dê-lhe um nome e prima Guardar aqui. Descarregue o JSON para conservar uma cópia fora do navegador.'],
    'case=pt-081&tool=twin3d')
  measure(
    ['¿Qué hay aquí y a qué distancia queda?','Elige ¿Qué hay aquí? y señala un punto para leer su altitud y los datos disponibles.','Acércate, elige Distancias a lugares y marca el origen. Sigue las líneas hasta los elementos cercanos.','Solo se consultan elementos cargados en el mapa. Son distancias directas, sin calcular rutas.'],
    ['What is here and how far away is it?','Choose What is here? and mark a point for elevation and available observations.','Zoom in, select Nearby features and mark the origin. Follow the lines to nearby features.','Only loaded map features are checked. Distances are straight lines, independent of routes.'],
    ['O que há aqui e a que distância?','Escolha O que há aqui? e marque um ponto para consultar altitude e dados disponíveis.','Aproxime o mapa, escolha Distâncias a locais e marque a origem. Siga as linhas até aos elementos próximos.','Só entram elementos carregados no mapa. São distâncias diretas, sem cálculo de rotas.'])
  measure(
    ['¿Cuánto sube un camino y cuánto mide?','En Pendiente y perfil traza una línea siguiendo las curvas del camino. Recorre la gráfica para localizar cada tramo.','En Distancia por el terreno compara la longitud horizontal con la que incluye desniveles. Lee subida y bajada por separado.','La pendiente entre extremos puede ser cero aunque cruces un valle. Si faltan cotas, acorta la línea o mueve los puntos.'],
    ['How long and steep is a path?','In Slope and profile trace the bends of the path. Move along the chart to locate each stretch.','In Ground distance compare horizontal length with terrain length. Read ascent and descent separately.','Endpoint slope can be zero across a valley. If heights are missing, shorten the line or move points.'],
    ['Qual é o comprimento e o declive de um caminho?','Em Declive e perfil siga as curvas do caminho. Percorra o gráfico para localizar cada troço.','Em Distância no terreno compare o comprimento horizontal com o que inclui desníveis. Leia subida e descida em separado.','O declive entre extremos pode ser zero mesmo atravessando um vale. Se faltarem cotas, encurte a linha ou mova os pontos.'])
  measure(
    ['¿Cuánta superficie ocupa una ladera?','En Área y perímetro rodea la parcela con tres o más puntos y cierra el contorno.','Pasa a Superficie en ladera y compara la proyección horizontal con el área que sigue el relieve.','El perímetro mide el borde. Las celdas grandes del modelo suavizan las pendientes pequeñas.'],
    ['How much land is on a slope?','In Area and perimeter mark at least three corners and close the outline.','Switch to Sloping surface and compare the horizontal footprint with the area along the terrain.','Perimeter measures the edge. Large model cells smooth out small slopes.'],
    ['Que área ocupa uma encosta?','Em Área e perímetro marque pelo menos três vértices e feche o contorno.','Passe a Superfície na encosta e compare a projeção horizontal com a área sobre o relevo.','O perímetro mede a margem. Células grandes do modelo suavizam pequenos declives.'])
  measure(
    ['¿Qué zona tiene más pendiente?','En Estudiar una zona dibuja el área de interés. Revisa relieve, cubierta y parte dentro del perímetro.','En Comparar dos zonas cierra primero A y luego B. Comprueba la cobertura de altitudes y compara las medias.','Una diferencia B menos A positiva indica que B es más inclinada. Un guion indica que falta una medida.'],
    ['Which area is steeper?','In Study an area draw the site. Check terrain, land cover and the part inside the outline.','In Compare two areas close A and then B. Check elevation coverage and compare the means.','A positive B minus A means B is steeper. A dash indicates a missing measurement.'],
    ['Qual das zonas é mais inclinada?','Em Estudar uma zona desenhe a área. Confira relevo, coberto e parte dentro do perímetro.','Em Comparar duas zonas feche A e depois B. Confira a cobertura de altitudes e compare as médias.','Se B menos A for positivo, B é mais inclinada. Um traço indica uma medição em falta.'])
  measure(
    ['¿Qué cambió dentro de mi zona?','Avanza al menos hasta el segundo mapa. En Cambio entre mapas elige dos fechas en orden.','Dibuja una zona que cruce el borde del fuego y compara la parte cartografiada en cada fecha.','El cambio solo se refiere a esa zona y puede incluir correcciones del mapa.'],
    ['What changed inside my area?','Advance to at least the second map. In Change between maps choose two dates in order.','Draw across the fire boundary and compare the mapped portion at each date.','The change applies only to this area and can include map corrections.'],
    ['O que mudou na minha zona?','Avance pelo menos até ao segundo mapa. Em Mudança entre mapas escolha duas datas por ordem.','Desenhe uma zona que atravesse o limite do fogo e compare a parte cartografada em cada data.','A mudança refere-se apenas a essa zona e pode incluir correções do mapa.'])
  measure(
    ['¿Qué se ve desde aquí?','Selecciona este instrumento y sitúa el observador.','Ajusta la altura del observador, la del objetivo y el radio. Mueve el punto a otra cumbre y compara.','La visibilidad es una estimación del relieve. Árboles, edificios o humo pueden ocultar la vista.'],
    ['What is visible here?','Select this instrument and place the observer.','Adjust observer height, target height and radius. Move to another summit and compare.','Visibility is estimated from terrain. Trees, buildings or smoke may block the view.'],
    ['O que se vê daqui?','Selecione este instrumento e marque o observador.','Ajuste a altura do observador, a do alvo e o raio. Mude para outro cume e compare.','A visibilidade é estimada pelo relevo. Árvores, edifícios ou fumo podem ocultar a vista.'])
  const compare = group('compare', t('Comparar','Compare','Comparar'))
  compare(
    ['¿Cómo veo el antes y el después?','Abre Comparar fechas. Elige un mapa en A y otro en B o pulsa Comparar fotos de antes y después si está disponible.','Arrastra la cortina sobre una referencia fija. Prueba Dos vistas para ver ambas fechas completas o Una vista para alternar.','Lee las fechas de A y B. Si un corte temporal bloquea una escena, avanza la cronología. Fuera del recorte sigue visible el fondo.'],
    ['How do I see before and after?','Open Compare dates. Pick a map for A and B or choose the before and after photo pair when available.','Drag the divider over a landmark. Use two views to see both dates in full or a single view to switch.','Read both dates. If a cutoff blocks a scene, advance the timeline. The base remains visible outside the crop.'],
    ['Como vejo o antes e o depois?','Abra Comparar datas. Escolha um mapa em A e outro em B ou selecione o par de fotos de antes e depois quando disponível.','Arraste a cortina sobre uma referência fixa. Use duas vistas para ver as datas completas ou uma para alternar.','Confira as datas. Se um corte bloquear uma cena, avance na cronologia. Fora do recorte permanece o fundo.'],
    'case=pt-029&tool=twin3d&cv=swipe')
  compare(
    ['¿Cómo interpreto el cambio dNBR?','En Evidencia comprueba el sensor y las fechas. En Análisis busca el cambio entre imágenes y los píxeles válidos.','Activa la capa dNBR para localizar huecos. En el par del estudio descarga el CSV y divide píxeles válidos entre píxeles del contorno.','Un valor positivo indica que bajó el índice NBR. Estación, sombras y nubes influyen. La mediana resume solo la parte comparable.'],
    ['How do I interpret dNBR?','Check sensor and dates in Evidence. In Analysis find image change and valid pixels.','Enable dNBR to locate gaps. Download the study pair CSV and divide valid pixels by pixels in the outline.','Positive values mean NBR fell. Seasons, shadows and clouds matter. The median covers only comparable pixels.'],
    ['Como interpreto a mudança dNBR?','Em Evidência confira sensor e datas. Em Análise procure a mudança entre imagens e píxeis válidos.','Ative dNBR para localizar lacunas. Descarregue o CSV do par do estudo e divida píxeis válidos pelos do perímetro.','Valores positivos indicam queda do NBR. Estação, sombras e nuvens influenciam. A mediana resume apenas a parte comparável.'])
  compare(
    ['¿Hay incendios parecidos o registros duplicados?','En Buscar fuegos similares elige archivo y variables. Actualiza la búsqueda y cambia los ejes para entender las diferencias.','Para contrastar dos registros del mismo lugar, abre los vínculos con GlobFire y compara las áreas finales.','La similitud depende de los criterios. El solape (IoU) divide el área común por la unión. Ni siquiera un solape alto confirma identidad.'],
    ['Are there similar fires or duplicate records?','In Find similar fires choose an archive and variables. Update the search and change axes to inspect differences.','For two records at the same site, open GlobFire links and compare final areas.','Similarity depends on criteria. Overlap (IoU) divides intersection by union. Even high overlap cannot confirm identity.'],
    ['Há fogos semelhantes ou registos duplicados?','Em Procurar fogos parecidos escolha arquivo e variáveis. Atualize a pesquisa e mude os eixos para ver diferenças.','Para dois registos do mesmo local abra as ligações ao GlobFire e compare áreas finais.','A semelhança depende dos critérios. A sobreposição (IoU) divide a interseção pela união. Mesmo um valor alto não confirma identidade.'],
    'case=pt-081&tool=compare')
  compare(
    ['¿Cómo compruebo si dos perímetros coinciden?','En un vínculo con GlobFire pulsa Áreas finales. Identifica en la leyenda el área común y la exclusiva de cada archivo. Vuelve a Cronología para seguir solo las celdas fechadas.','Si hay contraste óptico, compara el dNBR común con el del entorno. Revisa las fechas, la cobertura de cada zona y las escenas de la composición.','El contorno regional permanece fijo. Una diferencia positiva indica mayor cambio espectral dentro del área común. No mide severidad ni demuestra que sea el mismo incendio.'],
    ['How do I check two outlines?','In a GlobFire link choose Final areas. Read the shared and exclusive areas in the key. Return to Timeline to track dated cells.','If optical evidence is available compare shared dNBR with nearby land. Check dates, coverage in each area and scenes in the composite.','The regional outline stays fixed. Positive contrast means greater spectral change in the shared area. It cannot measure severity or establish identity.'],
    ['Como verifico dois perímetros?','Numa ligação ao GlobFire escolha Áreas finais. Identifique a área comum e as exclusivas na legenda. Volte a Cronologia para seguir as células datadas.','Se houver contraste ótico, compare o dNBR comum com o da área próxima. Confira datas, cobertura de cada zona e cenas da composição.','O perímetro regional fica fixo. Um contraste positivo indica maior alteração espectral na área comum. Não mede severidade nem prova que seja o mesmo fogo.'],
    'case=18871634&gy=2022&reference=effis-209585&render=measured&contrast=optical')
  const save = group('save',t('Guardar y exportar','Save and export','Guardar e exportar'))
  save(
    ['¿Cómo anoto algo o añado mi contorno?','En Anotar o descargar abre Cuaderno. Escribe una nota, pulsa Marcar punto, toca el mapa y guarda.','En Tu propio contorno carga un polígono GeoJSON en WGS 84 y pulsa Encuadrar. Crea una colección para reunir varias fichas.','Las notas y colecciones se guardan en este navegador. En una ventana privada puedes perderlas al cerrar.'],
    ['How do I add notes or my own outline?','Open Take notes or export and choose Notebook. Write a note, press Pick point, tap the map and save.','Load a WGS 84 GeoJSON polygon under Your own outline and press Fit. Create a collection to group records.','Notes and collections stay in this browser. Closing a private window may erase them.'],
    ['Como faço anotações ou adiciono um contorno?','Em Anotar ou descarregar abra Caderno. Escreva uma nota, prima Marcar ponto, toque no mapa e guarde.','Carregue um polígono GeoJSON em WGS 84 em O seu próprio contorno e prima Enquadrar. Crie uma coleção para agrupar fichas.','Notas e coleções ficam neste navegador. Numa janela privada pode perdê-las ao fechar.'],
    'case=pt-081&tool=proTools')
  save(
    ['¿Cómo retomo el trabajo en otro equipo?','En Anotar o descargar abre Guardar o abrir un proyecto. Descarga el proyecto privado.','En el otro equipo abre la misma ficha y elige Abrir archivo de proyecto. Comprueba la fecha y tus dibujos.','Incluye cámara, capas, notas y mediciones guardadas. Los vídeos y mapas externos quedan fuera. Trata el archivo como privado.'],
    ['How do I resume on another device?','Under Take notes or export open Save or open a project. Download the private project.','Open the same record on the other device and choose Open project file. Check the date and drawings.','Camera, layers, notes and saved measurements travel with the file. Videos and external maps are excluded. Keep it private.'],
    ['Como continuo noutro dispositivo?','Em Anotar ou descarregar abra Guardar ou abrir um projeto. Descarregue o projeto privado.','Abra a mesma ficha no outro dispositivo e escolha Abrir ficheiro de projeto. Confira a data e os desenhos.','Inclui câmara, camadas, notas e medições guardadas. Vídeos e mapas externos ficam de fora. Mantenha o ficheiro privado.'])
  save(
    ['¿Qué archivo necesito?','Sitúa la cronología en la fecha deseada. En Anotar o descargar → Exportar elige PDF para leer o CSV para calcular.','Para un SIG usa GeoJSON, GeoPackage o GeoParquet para geometrías y GeoTIFF para altitudes. Revisa si incluyes notas privadas.','Para citar una cifra usa también el expediente. Su CSV y JSON documentan las fuentes de toda la ficha, incluso datos posteriores al corte.'],
    ['Which file do I need?','Set the timeline. In Take notes or export → Export use PDF for reading or CSV for calculations.','For GIS use GeoJSON, GeoPackage or GeoParquet for shapes and GeoTIFF for elevations. Check whether private notes are included.','For citations also check the case file. Its CSV and JSON document the entire record, including later data.'],
    ['Que ficheiro escolho?','Ajuste a cronologia. Em Anotar ou descarregar → Exportar use PDF para ler ou CSV para calcular.','Para SIG use GeoJSON, GeoPackage ou GeoParquet para geometrias e GeoTIFF para altitudes. Confira se inclui notas privadas.','Para citar um valor consulte também o dossiê. O CSV e o JSON documentam a ficha inteira, mesmo dados posteriores ao corte.'])
  const teach = group('teach',t('Enseñar y compartir','Teach and share','Ensinar e partilhar'))
  teach(
    ['¿Cómo cito un mapa o un resultado?', 'Deja visible la fecha, la comparación o la medición que usaste. Pulsa Citar arriba. En las reproducciones detalladas está junto a la guía.', 'Copia el texto en APA o Harvard, o descarga BibTeX o RIS para tu gestor bibliográfico.', 'La referencia incluye la versión y las fuentes. Cita también al proveedor original. El enlace no conserva dibujos ni vídeos privados. Para repetir una medición guarda su JSON.'],
    ['How do I cite a map or result?', 'Select the date, comparison or measurement you used. Choose Cite at the top. In detailed replays, look next to the user guide.', 'Copy APA or Harvard text, or download BibTeX or RIS for your reference manager.', 'The reference includes the version and sources. Credit the original provider too. Links omit drawings and private videos. Save the JSON to repeat a measurement.'],
    ['Como cito um mapa ou resultado?', 'Escolha a data, comparação ou medição que utilizou. Prima Citar no topo. Nas reproduções detalhadas, procure junto ao guia.', 'Copie o texto em APA ou Harvard, ou descarregue BibTeX ou RIS para o gestor bibliográfico.', 'A referência inclui a versão e as fontes. Cite também a fonte original. A ligação não inclui desenhos nem vídeos privados. Guarde o JSON para repetir a medição.'],
  )
  teach(
    ['¿Cómo envío una vista o preparo una clase?','Elige fecha y encuadre, apaga las llamas y pulsa Compartir. Pega el enlace en otra pestaña para comprobar qué recibe la clase.','Para recorrer los mapas paso a paso abre Anotar o descargar → Clase y vídeo. Si el navegador lo permite, pulsa Grabar vídeo, reproduce y elige Detener y descargar.','El enlace público deja fuera las notas y mediciones personales. Identifica siempre la fuente y la fecha de la observación.'],
    ['How do I share a view or prepare a lesson?','Choose a date and framing, switch flames off and press Share. Paste the link in another tab to check the student view.','For a walkthrough open Take notes or export → Class & video. If supported, press Record video, play the timeline and choose Stop and download.','Public links exclude personal notes and measurements. Identify the source and observation date.'],
    ['Como partilho a vista ou preparo uma aula?','Escolha data e enquadramento, desligue as chamas e prima Partilhar. Cole a ligação noutro separador para conferir a vista dos alunos.','Abra Anotar ou descarregar → Aula e vídeo para avançar passo a passo. Se possível prima Gravar vídeo, reproduza e escolha Parar e descarregar.','A ligação pública exclui notas e medições pessoais. Indique a fonte e a data da observação.'])
  teach(
    ['¿Dónde veo un vuelo real o una reconstrucción?','En la ficha de Pinhão abre el vuelo original. Para una reconstrucción por satélite abre Larouco y entra en la vista detallada.','Usa el recorrido guiado y selecciona eventos. Activa las capas una a una y lee la procedencia.','SIM distingue los ejercicios de drones y recursos. Las trayectorias simuladas no documentan la intervención real.'],
    ['Where can I see recorded flight or reconstruction?','Open the recorded flight in Pinhão. For a satellite reconstruction use the detailed view in Larouco.','Follow the guided tour and select events. Enable layers individually and check provenance.','SIM marks drone and resource exercises. Simulated tracks cannot document the actual response.'],
    ['Onde vejo um voo real ou uma reconstrução?','Abra o voo original na ficha do Pinhão. Para uma reconstrução por satélite abra a vista detalhada de Larouco.','Siga a visita guiada e selecione eventos. Ative as camadas uma a uma e leia a origem.','SIM identifica exercícios de drones e recursos. Trajetórias simuladas não documentam a intervenção real.'],
    'case=larouco-2025-08')
  const lab = group('tools',t('Vídeo y modelos','Video and models','Vídeo e modelos'))
  lab(
    ['¿Cómo analizo un vídeo de dron?','Vuelve al atlas y pulsa Analizar mi vídeo. Elige un archivo local o prueba un ejemplo.','Espera a que cargue el modelo. Pausa en un fotograma y contrasta las marcas de humo o suelo quemado con la imagen.','El análisis se hace en tu dispositivo. Puede haber falsas alarmas. Los ejemplos son independientes del incendio que estabas viendo.'],
    ['How do I analyse drone footage?','Return to the atlas and choose Analyse my video. Select a local file or try an example.','Wait for the model. Pause on a frame and compare smoke or burned ground markings with the image.','Processing stays on your device. False alarms are possible. Examples are independent of the record you were viewing.'],
    ['Como analiso um vídeo de drone?','Volte ao atlas e escolha Analisar o meu vídeo. Selecione um ficheiro local ou um exemplo.','Aguarde o modelo. Pare num fotograma e compare as marcas de fumo ou solo queimado com a imagem.','A análise é local. Pode haver falsos alarmes. Os exemplos são independentes da ficha que estava a consultar.'],
    'tool=vision')
  lab(
    ['¿Cómo compruebo si un modelo acierta?','Desde el atlas abre Comparar modelos de predicción. Elige MODIS, GOFER o CEMS y selecciona un modelo.','Compara las probabilidades con las observaciones. En la misma prueba compara el error de Brier con el de mantener el mapa anterior.','Cuanto menor sea el error, mejor fue el resultado en esa prueba histórica. No sirve para pronosticar un incendio activo.'],
    ['How do I check a model?','From the atlas open Compare prediction models. Choose MODIS, GOFER or CEMS and select a model.','Compare probabilities with observations. Within the same test compare its Brier score with keeping the previous map unchanged.','Lower error means better performance on that historical test. Do not use it to forecast a live fire.'],
    ['Como avalio um modelo?','No atlas abra Comparar modelos de previsão. Escolha MODIS, GOFER ou CEMS e selecione um modelo.','Compare probabilidades e observações. Na mesma prova compare o erro de Brier com o de manter o mapa anterior.','Quanto menor o erro, melhor o resultado nessa prova histórica. Não serve para prever um incêndio ativo.'],
    'tool=lab')
  const reference = element('a',t('Métodos y fuentes ↓','Methods and sources ↓','Métodos e fontes ↓'))
  reference.href = '#methods'
  section.append(reference)
  return section
}
