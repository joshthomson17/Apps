// Makes vendor/three.min.js: three.js with only the parts poker's 3D table uses. Run it again after
// adding a name below.    node tools/three.mjs
import { execSync } from 'child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
const THREE = '0.170.0', ESBUILD = '0.28.2', USED = `WebGLRenderer PMREMGenerator Scene PerspectiveCamera Group Mesh InstancedMesh Points BufferGeometry BufferAttribute
  PlaneGeometry CylinderGeometry SphereGeometry LatheGeometry TorusGeometry MeshStandardMaterial MeshPhysicalMaterial MeshBasicMaterial ShaderMaterial CanvasTexture
  SpotLight DirectionalLight FogExp2 Color Vector2 Vector3 Quaternion Matrix4 ACESFilmicToneMapping`.split(/\s+/);
const dir = mkdtempSync(join(tmpdir(), 'three-')), out = new URL('../vendor/three.min.js', import.meta.url).pathname;
writeFileSync(join(dir, 'package.json'), '{"private":true}');
writeFileSync(join(dir, 'in.mjs'), `export { ${USED.join(', ')} } from 'three';`);
execSync(`npm i --ignore-scripts --no-audit --no-fund three@${THREE} esbuild@${ESBUILD}`, { cwd: dir, stdio: 'inherit' });
execSync(`npx esbuild in.mjs --bundle --minify --format=iife --global-name=THREE --legal-comments=none --outfile=${out}`, { cwd: dir, stdio: 'inherit' });
writeFileSync(out, `/* three.js ${THREE}, MIT licence, https://threejs.org. Only the parts used here: see tools/three.mjs */\n` + readFileSync(out, 'utf8'));
rmSync(dir, { recursive: true });
