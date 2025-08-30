/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// tslint:disable:organize-imports
// tslint:disable:ban-malformed-import-paths
// tslint:disable:no-new-decorators

import {LitElement, css, html} from 'lit';
import {customElement, property} from 'lit/decorators.js';
import {Analyser} from './analyser';

import * as THREE from 'three';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';

const NUCLEUS_RADIUS = 1;

/**
 * 3D live audio visual.
 */
@customElement('gdm-live-audio-visuals-3d')
export class GdmLiveAudioVisuals3D extends LitElement {
  private inputAnalyser!: Analyser;
  private outputAnalyser!: Analyser;
  private camera!: THREE.PerspectiveCamera;
  private composer!: EffectComposer;

  private nucleus!: THREE.Mesh;
  private nucleusOriginalPositions!: Float32Array;
  private ringsGroup!: THREE.Group;

  private lastTotalAmp = 0;

  private _outputNode!: AudioNode;

  @property()
  set outputNode(node: AudioNode) {
    this._outputNode = node;
    this.outputAnalyser = new Analyser(this._outputNode);
  }

  get outputNode() {
    return this._outputNode;
  }

  private _inputNode!: AudioNode;

  @property()
  set inputNode(node: AudioNode) {
    this._inputNode = node;
    this.inputAnalyser = new Analyser(this._inputNode);
  }

  get inputNode() {
    return this._inputNode;
  }

  private canvas!: HTMLCanvasElement;

  static styles = css`
    canvas {
      width: 100% !important;
      height: 100% !important;
      position: absolute;
      inset: 0;
      background-color: #000;
    }
  `;

  private init() {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.2);
    scene.add(ambientLight);

    this.camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.1,
      1000,
    );
    this.camera.position.set(0, 0, 10);

    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);

    const renderPass = new RenderPass(scene, this.camera);

    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.7, // Strength
      0.5, // Radius
      0.1, // Threshold
    );

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(renderPass);
    this.composer.addPass(bloomPass);

    // Nucleus
    const nucleusGeometry = new THREE.IcosahedronGeometry(NUCLEUS_RADIUS, 15);
    const nucleusMaterial = new THREE.MeshStandardMaterial({
      color: 0x888888,
      emissive: 0x555555,
      emissiveIntensity: 0.5,
      flatShading: true,
    });
    this.nucleus = new THREE.Mesh(nucleusGeometry, nucleusMaterial);
    this.nucleusOriginalPositions = new Float32Array(
      nucleusGeometry.attributes.position.array,
    );
    scene.add(this.nucleus);

    // Rings
    this.ringsGroup = new THREE.Group();
    const ringMaterial1 = new THREE.MeshStandardMaterial({
      color: 0xaaaaaa,
      emissive: 0xcccccc,
      emissiveIntensity: 0.8,
      wireframe: true,
      transparent: true,
      opacity: 0.8,
    });
    const ringMaterial2 = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 1.0,
      wireframe: true,
      transparent: true,
      opacity: 0.9,
    });
    const ringMaterialThick = new THREE.MeshStandardMaterial({
      color: 0x888888,
      emissive: 0xaaaaaa,
      emissiveIntensity: 0.7,
      wireframe: true,
      transparent: true,
      opacity: 0.6,
    });

    // Original Rings
    const ring1 = new THREE.Mesh(
      new THREE.TorusGeometry(4.2, 0.1, 16, 100),
      ringMaterialThick,
    );
    this.ringsGroup.add(ring1);

    const ring2 = new THREE.Mesh(
      new THREE.TorusGeometry(4.5, 0.02, 16, 100),
      ringMaterial1,
    );
    ring2.rotation.x = Math.PI / 4;
    this.ringsGroup.add(ring2);

    const ring3 = new THREE.Mesh(
      new THREE.TorusGeometry(4.8, 0.02, 16, 100),
      ringMaterial2,
    );
    ring3.rotation.x = Math.PI / 3;
    ring3.rotation.y = Math.PI / 6;
    this.ringsGroup.add(ring3);

    // New Rings
    const ring4 = new THREE.Mesh(
      new THREE.TorusGeometry(3.9, 0.02, 16, 100), // Innermost
      ringMaterial1,
    );
    ring4.rotation.x = -Math.PI / 5;
    this.ringsGroup.add(ring4);

    const ring5 = new THREE.Mesh(
      new THREE.TorusGeometry(5.1, 0.02, 16, 100), // Outermost
      ringMaterial2,
    );
    ring5.rotation.x = -Math.PI / 3;
    ring5.rotation.y = -Math.PI / 4;
    this.ringsGroup.add(ring5);

    scene.add(this.ringsGroup);

    // Initialize unique rotation properties for each ring
    this.ringsGroup.children.forEach((ring) => {
      const ringMesh = ring as THREE.Mesh;
      const material = ringMesh.material as THREE.MeshStandardMaterial;
      ring.userData.baseIntensity = material.emissiveIntensity;

      ring.userData.rotationSpeeds = new THREE.Vector3(
        (Math.random() - 0.5) * 0.01,
        (Math.random() - 0.5) * 0.005,
        (Math.random() - 0.5) * 0.01,
      );
    });

    const onWindowResize = () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
      this.composer.setSize(window.innerWidth, window.innerHeight);
    };

    window.addEventListener('resize', onWindowResize);
    onWindowResize();

    this.animation();
  }

  private animation() {
    requestAnimationFrame(() => this.animation());
    const time = Date.now() * 0.0005;

    this.inputAnalyser.update();
    this.outputAnalyser.update();

    const inputAmp =
      this.inputAnalyser.data.reduce((a, b) => a + b) /
      this.inputAnalyser.data.length /
      255;
    const outputAmp =
      this.outputAnalyser.data.reduce((a, b) => a + b) /
      this.outputAnalyser.data.length /
      255;
    const totalAmp = inputAmp + outputAmp;

    // Calculate transient for sharp sound reaction
    const ampDelta = totalAmp - this.lastTotalAmp;
    this.lastTotalAmp = totalAmp;
    const transient = Math.max(0, ampDelta);

    // Animate Nucleus
    const nucleusPositions = this.nucleus.geometry.attributes.position
      .array as Float32Array;
    const deformation = outputAmp * 0.5 + inputAmp * 0.2;
    for (let i = 0; i < nucleusPositions.length; i += 3) {
      const ox = this.nucleusOriginalPositions[i];
      const oy = this.nucleusOriginalPositions[i + 1];
      const oz = this.nucleusOriginalPositions[i + 2];

      const d =
        NUCLEUS_RADIUS +
        (Math.sin(ox * 5 + time * 3) *
          Math.cos(oy * 5 + time * 2) *
          0.1 *
          (1 + deformation));

      const vec = new THREE.Vector3(ox, oy, oz).normalize().multiplyScalar(d);
      nucleusPositions[i] = vec.x;
      nucleusPositions[i + 1] = vec.y;
      nucleusPositions[i + 2] = vec.z;
    }
    this.nucleus.geometry.attributes.position.needsUpdate = true;
    this.nucleus.geometry.computeVertexNormals();

    // Animate Rings
    const freqDataLength = this.inputAnalyser.data.length;
    const numRings = this.ringsGroup.children.length;
    const binsPerRing = Math.floor(freqDataLength / numRings);

    this.ringsGroup.children.forEach((ring, i) => {
      const ringMesh = ring as THREE.Mesh;
      const material = ringMesh.material as THREE.MeshStandardMaterial;

      const startBin = i * binsPerRing;
      const endBin =
        i === numRings - 1 ? freqDataLength : startBin + binsPerRing;

      let inputFreqSum = 0;
      for (let j = startBin; j < endBin; j++) {
        inputFreqSum += this.inputAnalyser.data[j];
      }
      const inputFreqAmp = (inputFreqSum / (endBin - startBin)) / 255 || 0;

      let outputFreqSum = 0;
      for (let j = startBin; j < endBin; j++) {
        outputFreqSum += this.outputAnalyser.data[j];
      }
      const outputFreqAmp = (outputFreqSum / (endBin - startBin)) / 255 || 0;
      const totalFreqAmp = inputFreqAmp + outputFreqAmp;

      // Update Brightness based on frequency amplitude
      if (
        material.emissiveIntensity !== undefined &&
        ring.userData.baseIntensity !== undefined
      ) {
        material.emissiveIntensity =
          ring.userData.baseIntensity + totalFreqAmp * 2.0;
      }

      // Update Speed based on frequency, amplitude, and transients
      const baseSpeedMultiplier = 1.0;
      const freqSpeedComponent = totalFreqAmp * 20.0;
      const transientSpeedComponent = transient * 50.0;
      const speedMultiplier =
        baseSpeedMultiplier + freqSpeedComponent + transientSpeedComponent;

      const speeds = ring.userData.rotationSpeeds as THREE.Vector3;
      if (speeds) {
        ring.rotation.x += speeds.x * speedMultiplier;
        ring.rotation.y += speeds.y * speedMultiplier;
        ring.rotation.z += speeds.z * speedMultiplier;
      }
    });

    this.composer.render();
  }

  protected firstUpdated() {
    this.canvas = this.shadowRoot!.querySelector('canvas') as HTMLCanvasElement;
    this.init();
  }

  protected render() {
    return html`<canvas></canvas>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gdm-live-audio-visuals-3d': GdmLiveAudioVisuals3D;
  }
}
