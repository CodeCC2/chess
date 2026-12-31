// The parts of three.js the game uses; `npm run vendor` bundles them into docs/vendor/three.js.
export {
  ACESFilmicToneMapping, BoxGeometry, CatmullRomCurve3, CubicBezierCurve, DirectionalLight, Euler, ExtrudeGeometry,
  Group, LatheGeometry, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera,
  Plane, PlaneGeometry, PMREMGenerator, QuadraticBezierCurve, Raycaster, Scene, ShadowMaterial, Shape,
  SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
export { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
export { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
