import { useEffect, useRef, useState } from 'react'
import type { CaseToolsProps } from '../contracts/atlasV2'
import { translate } from '../i18n/field'
import TwoClocks from '../modules/twoClocks'
import { Engine } from './map/engine'
import { ATTRIBUTION } from './map/style'

export default function MapArchive(props: Pick<CaseToolsProps,'locale'|'go'|'assetUrl'>) {
  const host=useRef<HTMLDivElement>(null)
  const [engine, setEngine]=useState<Engine>()
  const [failed,fail]=useState(false)
  const t=translate(props.locale)
  useEffect(()=>{
    const el=host.current!
    const e=new Engine(el,'map', {center:[16,34],zoom:1.4})
    let alive=true
    const lost=()=>fail(true)
    const resize=new ResizeObserver(()=>e.map.resize())
    resize.observe(el)
    e.map.on('webglcontextlost',lost)
    e.ready.then(()=>{if(alive){e.startView();setEngine(e)}},()=>{if(alive)lost()})
    return ()=>{
      alive=false
      resize.disconnect()
      e.map.off('webglcontextlost',lost)
      e.destroy()
    }
  },[])
  return <>
    <div className="fa-stage">
      <div ref={host} className="fa-map" data-base="map"/>
      <small className="archive-credit">{ATTRIBUTION.slice(2).map(([name,href,title])=><a key={name} href={href} title={title} target="_blank" rel="noreferrer">{name}</a>)} · Copernicus EMS</small>
    </div>
    <div className="library-panel">
      {failed ? <p role="alert">{t('No se pudo abrir el mapa.','Map unavailable.','Mapa indisponível.')} <button onClick={()=>location.reload()}>{t('Reintentar','Retry','Repetir')}</button></p> :
       engine ? <TwoClocks {...props} engine={engine}/> : <p role="status">{t('Cargando mapas…','Loading maps…','A carregar mapas…')}</p>}
    </div>
  </>
}
