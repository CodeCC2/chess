// The parts of three.js the game uses; `npm run vendor` bundles them into docs/vendor/three.js.
export {
  BufferAttribute, BufferGeometry, CircleGeometry, Color, CubicBezierCurve,
  DirectionalLight, Euler, ExtrudeGeometry, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshPhysicalMaterial,
  MeshStandardMaterial, NeutralToneMapping, PCFShadowMap, PerspectiveCamera, Plane, PlaneGeometry, PMREMGenerator, QuadraticBezierCurve,
  Raycaster, RingGeometry, Scene, Shape, ShapeGeometry, ShapeUtils, SphereGeometry, SRGBColorSpace, Texture, TorusGeometry,
  Vector2, Vector3, WebGLRenderer,
} from 'three';
export { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
export { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
export { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
