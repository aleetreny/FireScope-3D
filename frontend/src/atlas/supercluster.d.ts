declare module 'supercluster' {
  export interface Options<P, C> {
    minZoom?: number
    maxZoom?: number
    minPoints?: number
    radius?: number
    extent?: number
    nodeSize?: number
    log?: boolean
    generateId?: boolean
    map?: (props: P) => C
    reduce?: (accumulated: C, props: C) => void
  }
  export interface ClusterProperties {
    cluster: true
    cluster_id: number
    point_count: number
    point_count_abbreviated: string | number
  }
  type Feature<T> = GeoJSON.Feature<GeoJSON.Point, T>
  export default class Supercluster<P = GeoJSON.GeoJsonProperties, C = GeoJSON.GeoJsonProperties> {
    constructor(options?: Options<P, C>)
    load(points: Feature<P>[]): this
    getClusters(bbox: [number, number, number, number], zoom: number): Feature<P | (ClusterProperties & C)>[]
    getChildren(clusterId: number): Feature<P | (ClusterProperties & C)>[]
    getLeaves(clusterId: number, limit?: number, offset?: number): Feature<P>[]
    getClusterExpansionZoom(clusterId: number): number
  }
}
