import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { VRM, VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";

export type Emotion = "neutral" | "happy" | "excited" | "surprised" | "thinking" | "angry";

interface Avatar3DProps {
  mouthOpen: number; // 0.0 to 1.0
  emotion: Emotion;
  isSpeaking: boolean;
  isSinging?: boolean;
  vrmUrl?: string;
  aiName?: string;
  showSubtitle?: boolean;
  subtitle?: string;
  viewerQuestion?: string;
  viewerAuthor?: string;
  fullBody?: boolean;
  facingYaw?: number;
  isWalking?: boolean;
  altAnimationUrl?: string;
  useAltAnimation?: boolean;
}

const EMOTION_HEX: Record<Emotion, number> = {
  happy: 0xff4f9a,
  excited: 0x38bdf8,
  surprised: 0xfacc15,
  thinking: 0xa855f7,
  angry: 0xef4444,
  neutral: 0x60a5fa,
};

const EMOTION_CSS: Record<Emotion, string> = {
  happy: "#ff4f9a",
  excited: "#38bdf8",
  surprised: "#facc15",
  thinking: "#a855f7",
  angry: "#ef4444",
  neutral: "#60a5fa",
};

export const Avatar3D: React.FC<Avatar3DProps> = ({
  mouthOpen,
  emotion,
  isSpeaking,
  isSinging = false,
  vrmUrl = "/avatar.vrm",
  aiName = "Mia",
  showSubtitle = true,
  subtitle,
  viewerQuestion,
  viewerAuthor,
  fullBody = false,
  facingYaw = 0,
  isWalking = false,
  altAnimationUrl,
  useAltAnimation = false,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ mouthOpen, emotion, isSpeaking, isSinging, facingYaw, isWalking, useAltAnimation });
  const setAltActionRef = useRef<((url: string) => void) | null>(null);
  const [vrmLoaded, setVrmLoaded] = useState(false);
  const [vrmStatus, setVrmStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [loadPct, setLoadPct] = useState<number>(0);

  useEffect(() => {
    if (altAnimationUrl && setAltActionRef.current) {
      setAltActionRef.current(altAnimationUrl);
    }
  }, [altAnimationUrl]);

  useEffect(() => {
    stateRef.current = { mouthOpen, emotion, isSpeaking, isSinging, facingYaw, isWalking, useAltAnimation };
  }, [mouthOpen, emotion, isSpeaking, isSinging, facingYaw, isWalking, useAltAnimation]);

  useEffect(() => {
    if (altAnimationUrl && setAltActionRef.current) {
      setAltActionRef.current(altAnimationUrl);
    }
  }, [altAnimationUrl]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    setVrmLoaded(false);
    setVrmStatus("loading");

    const width = container.clientWidth || 320;
    const height = container.clientHeight || 340;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, width / height, 0.1, 100);
    camera.position.set(0, 1.38, 3.4);
    camera.lookAt(0, 1.24, 0);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (err) {
      console.error("WebGLRenderer init failed:", err);
      setVrmStatus("error");
      return;
    }
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Studio Lighting
    const ambient = new THREE.AmbientLight(0xffffff, 1.15);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff5ee, 1.45);
    keyLight.position.set(1.8, 3.0, 3.2);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0x38bdf8, 1.8, 8);
    rimLight.position.set(-1.5, 1.8, -1.5);
    scene.add(rimLight);

    // Fallback simple 3D bust (only added if VRM fails after retries)
    const fallbackGroup = new THREE.Group();
    fallbackGroup.visible = false;
    scene.add(fallbackGroup);

    const skinMat = new THREE.MeshStandardMaterial({ color: 0xffdfd2, roughness: 0.55 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x4d3c38, roughness: 0.45 });
    const armorMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.25, metalness: 0.35 });
    const mechMat = new THREE.MeshStandardMaterial({ color: 0x262936, roughness: 0.45, metalness: 0.6 });
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.2 });

    const fbTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 0.85, 24), armorMat);
    fbTorso.position.y = 0.45;
    fallbackGroup.add(fbTorso);

    const fbHead = new THREE.Group();
    fbHead.position.y = 1.35;
    fallbackGroup.add(fbHead);
    fbHead.add(new THREE.Mesh(new THREE.SphereGeometry(0.34, 28, 28), skinMat));
    const fbHair = new THREE.Mesh(new THREE.SphereGeometry(0.365, 24, 24, 0, Math.PI * 2, 0, Math.PI * 0.6), hairMat);
    fbHair.position.y = 0.04;
    fbHead.add(fbHair);
    const fbMouth = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 12), new THREE.MeshBasicMaterial({ color: 0xb84a5e }));
    fbMouth.position.set(0, -0.15, 0.31);
    fbMouth.scale.set(1.1, 0.25, 0.4);
    fbHead.add(fbMouth);
    const fbBand = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.025, 10, 28, Math.PI), mechMat);
    fbBand.position.y = 0.04;
    fbHead.add(fbBand);

    // Background halo ring removed per user preference

    // Try loading VRM or Avaturn GLB model with automatic retries
    let activeVrm: VRM | null = null;
    let glbScene: THREE.Object3D | null = null;
    let glbMixer: THREE.AnimationMixer | null = null;
    let glbActionA: THREE.AnimationAction | null = null;
    let glbActionB: THREE.AnimationAction | null = null;
    let glbActionAlt: THREE.AnimationAction | null = null;
    let glbActiveAction: THREE.AnimationAction | null = null;
    let currentUseAlt = false;
    let glbClipDuration = 0;
    let smoothGlbMouth = 0;
    const glbMorphMeshes: THREE.Mesh[] = [];
    const glbBones: Record<string, THREE.Bone> = {};
    const setGlbMorph = (name: string, val: number) => {
      for (const m of glbMorphMeshes) {
        const idx = m.morphTargetDictionary?.[name];
        if (idx !== undefined && m.morphTargetInfluences) {
          m.morphTargetInfluences[idx] = val;
        }
      }
    };

    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    const loadVrmWithRetry = (attempt: number) => {
      if (disposed) return;
      loader.load(
        vrmUrl,
        (gltf) => {
          if (disposed) return;
          const vrm = gltf.userData.vrm as VRM | undefined;
          if (!vrm) {
            // Standard GLB (e.g. Avaturn with ARKit blendshapes & embedded animation)
            glbMorphMeshes.length = 0;
            gltf.scene.traverse((obj: any) => {
              if (obj.isMesh && obj.morphTargetDictionary && obj.morphTargetInfluences) {
                glbMorphMeshes.push(obj);
              }
              if (obj.isBone && obj.name) {
                glbBones[obj.name] = obj;
              }
            });
            if (gltf.animations && gltf.animations.length > 0) {
              glbMixer = new THREE.AnimationMixer(gltf.scene);
              const clipA = gltf.animations[0];
              const clipB = clipA.clone();
              glbClipDuration = clipA.duration;
              glbActionA = glbMixer.clipAction(clipA);
              glbActionB = glbMixer.clipAction(clipB);
              if (fullBody) {
                glbActionA.setLoop(THREE.LoopRepeat, Infinity);
                glbActionA.play();
                glbActiveAction = glbActionA;
                const altClipCache = new Map<string, THREE.AnimationClip>();
                const applyAltClip = (clip: THREE.AnimationClip) => {
                  if (disposed || !glbMixer) return;
                  const nextAltAct = glbMixer.clipAction(clip);
                  nextAltAct.setLoop(THREE.LoopRepeat, Infinity);
                  if ((glbActionAlt && glbActiveAction === glbActionAlt) || stateRef.current.useAltAnimation) {
                    if (glbActiveAction && glbActiveAction !== nextAltAct) {
                      nextAltAct.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
                      glbActiveAction.crossFadeTo(nextAltAct, 0.55, false);
                      glbActiveAction = nextAltAct;
                    }
                  }
                  glbActionAlt = nextAltAct;
                };
                setAltActionRef.current = (url: string) => {
                  const cached = altClipCache.get(url);
                  if (cached) {
                    applyAltClip(cached);
                    return;
                  }
                  loader.load(url, (altGltf) => {
                    if (disposed || !altGltf.animations?.length) return;
                    altClipCache.set(url, altGltf.animations[0]);
                    applyAltClip(altGltf.animations[0]);
                  });
                };
                if (altAnimationUrl) {
                  setAltActionRef.current(altAnimationUrl);
                }
              } else {
                glbActionA.setLoop(THREE.LoopOnce, 1);
                glbActionB.setLoop(THREE.LoopOnce, 1);
                glbActionA.clampWhenFinished = true;
                glbActionB.clampWhenFinished = true;
                glbActionA.play();
                glbActiveAction = glbActionA;
              }
            }
            if (fullBody) {
              camera.position.set(0, 0.98, 3.55);
              camera.lookAt(0, 0.95, 0);
            } else if (glbBones.Head) {
              const hp = new THREE.Vector3();
              glbBones.Head.getWorldPosition(hp);
              camera.position.set(0, hp.y - 0.28, 2.75);
              camera.lookAt(0, hp.y - 0.38, 0);
            }
            glbScene = gltf.scene;
            scene.remove(fallbackGroup);
            scene.add(gltf.scene);
            setVrmLoaded(true);
            setVrmStatus("loaded");
            return;
          }

          VRMUtils.removeUnnecessaryVertices(gltf.scene);
          VRMUtils.combineSkeletons(gltf.scene);
          VRMUtils.rotateVRM0(vrm);

          // Relax arms down from T-pose
          const leftUpperArm = vrm.humanoid?.getNormalizedBoneNode("leftUpperArm");
          const rightUpperArm = vrm.humanoid?.getNormalizedBoneNode("rightUpperArm");
          const leftLowerArm = vrm.humanoid?.getNormalizedBoneNode("leftLowerArm");
          const rightLowerArm = vrm.humanoid?.getNormalizedBoneNode("rightLowerArm");
          if (leftUpperArm) leftUpperArm.rotation.z = -1.2;
          if (rightUpperArm) rightUpperArm.rotation.z = 1.2;
          if (leftLowerArm) leftLowerArm.rotation.y = -0.18;
          if (rightLowerArm) rightLowerArm.rotation.y = 0.18;

          // Frame camera nicely on VRM head / upper chest
          const headNode = vrm.humanoid?.getNormalizedBoneNode("head");
          if (headNode) {
            const headPos = new THREE.Vector3();
            headNode.getWorldPosition(headPos);
            camera.position.set(0, headPos.y + 0.02, 1.35);
            camera.lookAt(0, headPos.y - 0.08, 0);
          }

          scene.remove(fallbackGroup);
          scene.add(vrm.scene);
          activeVrm = vrm;
          setVrmLoaded(true);
          setVrmStatus("loaded");
        },
        (progress) => {
          if (disposed) return;
          const total = progress.total && progress.total > 0 ? progress.total : 11100000;
          setLoadPct(Math.min(99, Math.round((progress.loaded / total) * 100)));
        },
        (err) => {
          console.error("VRM load error (attempt " + attempt + "):", err);
          if (disposed) return;
          if (attempt < 5) {
            window.setTimeout(() => loadVrmWithRetry(attempt + 1), 1500);
          } else {
            fallbackGroup.visible = true;
            setVrmStatus("error");
          }
        }
      );
    };
    loadVrmWithRetry(1);

    let rafId = 0;
    const clock = new THREE.Clock();
    let nextBlink = 2.0;
    let blinkAmount = 0;
    let nextWink = 9.0;
    let winkAmount = 0;
    let idlePose = 0;
    let nextPoseAt = 8.0;
    let nextFingerBiteAt = 180.0;
    let lookTargetX = 0;
    let lookTargetY = 0;
    let nextLookAt = 2.5;

    const animate = () => {
      const delta = clock.getDelta();
      const elapsed = clock.elapsedTime;
      const { mouthOpen: mOpen, emotion: emo, isSpeaking: speaking, isSinging: singing, facingYaw: targetYaw, isWalking: walking, useAltAnimation: wantAlt } = stateRef.current;

      const targetHex = EMOTION_HEX[emo] || 0x60a5fa;
      glowMat.color.lerp(new THREE.Color(targetHex), 0.08);
      glowMat.emissive.lerp(new THREE.Color(targetHex), 0.08);
      rimLight.color.lerp(new THREE.Color(targetHex), 0.08);

      // Blink & occasional cute wink timing
      if (elapsed > nextBlink) {
        blinkAmount = 1;
        nextBlink = elapsed + 2.2 + Math.random() * 2.8;
      }
      blinkAmount = Math.max(0, blinkAmount - 0.14);

      if (elapsed > nextWink) {
        winkAmount = 1;
        nextWink = elapsed + 10 + Math.random() * 8;
      }
      winkAmount = Math.max(0, winkAmount - 0.08);

      // Keep relaxed poses (0 & 3) continuous; trigger cute finger-bite (2) ~once every 3 minutes (180s) for 6s
      if (elapsed > nextPoseAt) {
        if (idlePose === 2) {
          idlePose = 0;
          nextPoseAt = elapsed + 8.0 + Math.random() * 4.0;
        } else if (elapsed >= nextFingerBiteAt) {
          idlePose = 2;
          nextPoseAt = elapsed + 6.0;
          nextFingerBiteAt = elapsed + 180.0;
        } else {
          idlePose = idlePose === 0 ? 3 : 0;
          nextPoseAt = elapsed + 8.0 + Math.random() * 4.0;
        }
      }
      if (elapsed > nextLookAt) {
        lookTargetX = (Math.random() - 0.5) * 0.22;
        lookTargetY = (Math.random() - 0.4) * 0.1;
        nextLookAt = elapsed + 2.0 + Math.random() * 2.5;
      }

      if (activeVrm) {
        const head = activeVrm.humanoid?.getNormalizedBoneNode("head");
        const neck = activeVrm.humanoid?.getNormalizedBoneNode("neck");
        const chest = activeVrm.humanoid?.getNormalizedBoneNode("chest");
        const spine = activeVrm.humanoid?.getNormalizedBoneNode("spine");
        const hips = activeVrm.humanoid?.getNormalizedBoneNode("hips");
        const lUpper = activeVrm.humanoid?.getNormalizedBoneNode("leftUpperArm");
        const rUpper = activeVrm.humanoid?.getNormalizedBoneNode("rightUpperArm");
        const lLower = activeVrm.humanoid?.getNormalizedBoneNode("leftLowerArm");
        const rLower = activeVrm.humanoid?.getNormalizedBoneNode("rightLowerArm");
        const lHand = activeVrm.humanoid?.getNormalizedBoneNode("leftHand");
        const rHand = activeVrm.humanoid?.getNormalizedBoneNode("rightHand");
        const rThumb1 = activeVrm.humanoid?.getNormalizedBoneNode("rightThumbProximal");
        const rIndex1 = activeVrm.humanoid?.getNormalizedBoneNode("rightIndexProximal");
        const rIndex2 = activeVrm.humanoid?.getNormalizedBoneNode("rightIndexIntermediate");
        const rIndex3 = activeVrm.humanoid?.getNormalizedBoneNode("rightIndexDistal");
        const rMiddle1 = activeVrm.humanoid?.getNormalizedBoneNode("rightMiddleProximal");
        const rMiddle2 = activeVrm.humanoid?.getNormalizedBoneNode("rightMiddleIntermediate");
        const rRing1 = activeVrm.humanoid?.getNormalizedBoneNode("rightRingProximal");
        const rRing2 = activeVrm.humanoid?.getNormalizedBoneNode("rightRingIntermediate");
        const rLittle1 = activeVrm.humanoid?.getNormalizedBoneNode("rightLittleProximal");
        const rLittle2 = activeVrm.humanoid?.getNormalizedBoneNode("rightLittleIntermediate");

        // Subtle breathing & feminine weight shift
        const breath = Math.sin(elapsed * 2.1);
        if (hips) {
          hips.rotation.z += ((Math.sin(elapsed * 0.55) * 0.025) - hips.rotation.z) * 0.06;
        }
        if (chest) {
          chest.rotation.x += ((breath * 0.02 + (emo === "angry" && speaking ? 0.05 : 0)) - chest.rotation.x) * 0.08;
        }
        if (spine) {
          const targetSpineY = singing
            ? Math.sin(elapsed * 2.4) * 0.1
            : speaking
            ? Math.sin(elapsed * 0.9) * 0.07
            : idlePose === 2
            ? lookTargetX * 0.35
            : Math.sin(elapsed * 0.55) * 0.025;
          spine.rotation.x += ((singing ? Math.sin(elapsed * 4.8) * 0.035 : breath * 0.015) - spine.rotation.x) * 0.08;
          spine.rotation.y += (targetSpineY - spine.rotation.y) * 0.06;
        }
        if (neck) {
          const targetNeckY = speaking
            ? Math.sin(elapsed * (singing ? 2.4 : 1.3)) * 0.1
            : lookTargetX * 0.55;
          neck.rotation.y += (targetNeckY - neck.rotation.y) * 0.06;
        }
        if (head) {
          const targetHeadX = singing
            ? Math.sin(elapsed * 4.8) * 0.05
            : speaking
            ? Math.sin(elapsed * (emo === "angry" ? 7.0 : 4.8)) * (0.035 + mOpen * 0.05)
            : lookTargetY + breath * 0.018;
          const targetHeadZ =
            emo === "thinking"
              ? 0.14
              : emo === "angry"
              ? -0.06
              : singing
              ? Math.sin(elapsed * 2.4) * 0.1
              : speaking
              ? Math.cos(elapsed * 2.4) * 0.045
              : idlePose === 1
              ? 0.11
              : idlePose === 2
              ? -0.09
              : Math.sin(elapsed * 0.7) * 0.03;
          head.rotation.x += (targetHeadX - head.rotation.x) * 0.1;
          head.rotation.z += (targetHeadZ - head.rotation.z) * 0.07;
        }

        // Expressive Arm & Hand Gestures (keep upper arms tucked naturally; bend forearms forward via Y, not sideways via Z)
        const gestureAmp = speaking ? 0.14 + mOpen * 0.18 : 0.02;
        const excitedBoost = emo === "excited" || emo === "surprised" || emo === "angry" ? 1.3 : 1.0;

        let targetLUpperZ = -1.3;
        let targetRUpperZ = 1.3;
        let targetLUpperY = -0.06;
        let targetRUpperY = 0.06;
        let targetLUpperX = 0;
        let targetRUpperX = 0;
        let targetLLowerZ = 0;
        let targetRLowerZ = 0;
        let targetLLowerY = -0.22;
        let targetRLowerY = 0.22;
        let targetLHandZ = Math.sin(elapsed * 1.6) * 0.04;
        let targetRHandZ = Math.cos(elapsed * 1.6) * 0.04;
        let targetRHandY = 0;

        if (speaking) {
          if (singing) {
            targetLUpperZ = -1.16;
            targetRUpperZ = 1.16;
            targetLUpperY = -0.32 + Math.sin(elapsed * 4.8) * 0.16;
            targetRUpperY = 0.32 - Math.sin(elapsed * 4.8) * 0.16;
            targetLLowerY = -1.05 - Math.sin(elapsed * 4.8) * 0.25;
            targetRLowerY = 1.05 + Math.sin(elapsed * 4.8) * 0.25;
            targetLHandZ = Math.sin(elapsed * 4.8) * 0.2;
            targetRHandZ = Math.cos(elapsed * 4.8) * 0.2;
          } else if (emo === "thinking") {
            targetRUpperZ = 0.88;
            targetRUpperY = 1.28;
            targetRUpperX = -0.45;
            targetRLowerY = 2.08 + Math.sin(elapsed * 3.2) * 0.02;
            targetRLowerZ = -0.62;
            targetRHandZ = 0.28 + Math.sin(elapsed * 3.2) * 0.03;
            targetRHandY = 0.95;
          } else if (emo === "angry") {
            targetLUpperY = -0.35 - Math.abs(Math.sin(elapsed * 4.5)) * 0.18;
            targetRUpperY = 0.35 + Math.abs(Math.cos(elapsed * 4.5)) * 0.18;
            targetLLowerY = -0.85 - Math.sin(elapsed * 5.2) * 0.15;
            targetRLowerY = 0.85 + Math.cos(elapsed * 5.2) * 0.15;
            targetLHandZ = Math.sin(elapsed * 7.0) * 0.18;
            targetRHandZ = Math.cos(elapsed * 7.0) * 0.18;
          } else {
            targetLUpperY = -0.18 - Math.abs(Math.sin(elapsed * 2.4)) * gestureAmp * excitedBoost;
            targetRUpperY = 0.18 + Math.abs(Math.cos(elapsed * 2.2)) * gestureAmp * excitedBoost;
            targetLLowerY = -0.55 - Math.sin(elapsed * 3.0) * 0.22;
            targetRLowerY = 0.55 + Math.cos(elapsed * 2.8) * 0.22;
            targetLHandZ = Math.sin(elapsed * 4.2) * 0.14;
            targetRHandZ = Math.cos(elapsed * 3.9) * 0.14;
          }
        } else {
          // Natural feminine idle poses
          if (idlePose === 2) {
            // Cute index fingertip gently bitten inside smiling lips (elbow tucked close to body)
            targetRUpperZ = 0.88;
            targetRUpperY = 1.28;
            targetRUpperX = -0.45;
            targetRLowerY = 2.08 + Math.sin(elapsed * 3.2) * 0.02;
            targetRLowerZ = -0.62;
            targetRHandZ = 0.28 + Math.sin(elapsed * 3.2) * 0.03;
            targetRHandY = 0.95;
          } else if (idlePose === 3) {
            // Hands gently held together lower down in front of waist
            targetLUpperZ = -1.24;
            targetRUpperZ = 1.24;
            targetLUpperY = -0.35;
            targetRUpperY = 0.35;
            targetLUpperX = -0.1;
            targetRUpperX = -0.1;
            targetLLowerY = -1.05;
            targetRLowerY = 1.05;
            targetLLowerZ = 0.02;
            targetRLowerZ = -0.02;
          }
        }

        const lerpRate = speaking ? 0.12 : 0.055;
        if (lUpper) {
          lUpper.rotation.z += (targetLUpperZ - lUpper.rotation.z) * lerpRate;
          lUpper.rotation.y += (targetLUpperY - lUpper.rotation.y) * lerpRate;
          lUpper.rotation.x += (targetLUpperX - lUpper.rotation.x) * lerpRate;
        }
        if (rUpper) {
          rUpper.rotation.z += (targetRUpperZ - rUpper.rotation.z) * lerpRate;
          rUpper.rotation.y += (targetRUpperY - rUpper.rotation.y) * lerpRate;
          rUpper.rotation.x += (targetRUpperX - rUpper.rotation.x) * lerpRate;
        }
        if (lLower) {
          lLower.rotation.z += (targetLLowerZ - lLower.rotation.z) * lerpRate;
          lLower.rotation.y += (targetLLowerY - lLower.rotation.y) * lerpRate;
        }
        if (rLower) {
          rLower.rotation.z += (targetRLowerZ - rLower.rotation.z) * lerpRate;
          rLower.rotation.y += (targetRLowerY - rLower.rotation.y) * lerpRate;
        }
        if (lHand) {
          lHand.rotation.z += (targetLHandZ - lHand.rotation.z) * lerpRate;
        }
        if (rHand) {
          rHand.rotation.z += (targetRHandZ - rHand.rotation.z) * lerpRate;
          rHand.rotation.y += (targetRHandY - rHand.rotation.y) * lerpRate;
        }

        // Cute finger-bite pose: curve index slightly at lips, curl thumb/middle/ring/little into soft fist
        const fingerPoint = (!speaking && idlePose === 2) || (speaking && emo === "thinking");
        const targetIndex1 = fingerPoint ? 0.15 + Math.sin(elapsed * 3.2) * 0.04 : 0.12;
        const targetIndex2 = fingerPoint ? 0.35 : 0.12;
        const targetIndex3 = fingerPoint ? 0.3 : 0.1;
        const targetThumb = fingerPoint ? 0.65 : 0.1;
        const targetCurl = fingerPoint ? 1.35 : 0.18;
        if (rThumb1) rThumb1.rotation.y += (targetThumb - rThumb1.rotation.y) * lerpRate;
        if (rIndex1) rIndex1.rotation.z += (targetIndex1 - rIndex1.rotation.z) * lerpRate;
        if (rIndex2) rIndex2.rotation.z += (targetIndex2 - rIndex2.rotation.z) * lerpRate;
        if (rIndex3) rIndex3.rotation.z += (targetIndex3 - rIndex3.rotation.z) * lerpRate;
        if (rMiddle1) rMiddle1.rotation.z += (targetCurl - rMiddle1.rotation.z) * lerpRate;
        if (rMiddle2) rMiddle2.rotation.z += (targetCurl - rMiddle2.rotation.z) * lerpRate;
        if (rRing1) rRing1.rotation.z += (targetCurl - rRing1.rotation.z) * lerpRate;
        if (rRing2) rRing2.rotation.z += (targetCurl - rRing2.rotation.z) * lerpRate;
        if (rLittle1) rLittle1.rotation.z += (targetCurl - rLittle1.rotation.z) * lerpRate;
        if (rLittle2) rLittle2.rotation.z += (targetCurl - rLittle2.rotation.z) * lerpRate;

        const em = activeVrm.expressionManager;
        if (em) {
          if (winkAmount > 0.05 && !speaking) {
            em.setValue("blinkLeft", winkAmount);
            em.setValue("blinkRight", 0);
            em.setValue("blink", 0);
          } else {
            em.setValue("blinkLeft", 0);
            em.setValue("blinkRight", 0);
            em.setValue("blink", blinkAmount);
          }
          const mouthVal = speaking ? Math.min(1, mOpen * 1.1) : idlePose === 2 ? 0.22 : 0;
          em.setValue("aa", mouthVal);
          em.setValue(
            "ou",
            speaking ? Math.max(0, Math.sin(elapsed * 9) * mouthVal * 0.25) : 0
          );
          em.setValue(
            "happy",
            emo === "angry"
              ? 0
              : emo === "happy" || emo === "excited"
              ? speaking
                ? 0.22
                : idlePose === 1 || idlePose === 2 || winkAmount > 0.05
                ? 0.6
                : 0.42
              : 0
          );
          em.setValue("surprised", emo === "surprised" && !speaking ? 0.6 : 0);
          em.setValue("angry", emo === "angry" ? 0.9 : 0);
        }

        activeVrm.update(delta);
      } else if (glbMorphMeshes.length > 0 || glbMixer) {
        if (glbScene) {
          glbScene.rotation.y += (targetYaw - glbScene.rotation.y) * 0.12;
        }
        if (glbMixer) {
          if (glbActionAlt && glbActionA && wantAlt !== currentUseAlt) {
            currentUseAlt = wantAlt;
            const nextAct = wantAlt ? glbActionAlt : glbActionA;
            nextAct.paused = false;
            nextAct.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
            if (glbActiveAction && glbActiveAction !== nextAct) {
              glbActiveAction.crossFadeTo(nextAct, 0.35, false);
            }
            glbActiveAction = nextAct;
          }
          if (wantAlt && !glbActionAlt && glbActionA) {
            // Wait in place if alt animation (model 5) is still downloading
            glbActionA.paused = true;
          } else if (!wantAlt && glbActionA && glbActionA.paused) {
            glbActionA.paused = false;
          }
          const playingWalk = walking && !currentUseAlt && !wantAlt;
          glbMixer.timeScale = playingWalk ? 1.0 : 1.0;
          glbMixer.update(delta);
          if (fullBody && playingWalk && glbActionA && glbActionA.time >= 1.16) {
            glbActionA.time = glbActionA.time % 1.16;
          }
          if (!fullBody && glbActiveAction && glbClipDuration > 0.6 && glbActiveAction.time >= glbClipDuration - 0.4) {
            const nextAction = glbActiveAction === glbActionA ? glbActionB : glbActionA;
            if (nextAction) {
              nextAction.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
              glbActiveAction.crossFadeTo(nextAction, 0.4, false);
              glbActiveAction = nextAction;
            }
          }
        }
        setGlbMorph("eyeBlinkLeft", blinkAmount);
        setGlbMorph("eyeBlinkRight", blinkAmount);
        setGlbMorph("eyesClosed", blinkAmount * 0.7);

        const targetMouth = speaking ? Math.min(0.38, mOpen * 0.45) : 0;
        smoothGlbMouth += (targetMouth - smoothGlbMouth) * 0.32;
        setGlbMorph("mouthOpen", 0);
        setGlbMorph("jawOpen", smoothGlbMouth);
        setGlbMorph("viseme_aa", 0);
        setGlbMorph("viseme_O", speaking ? Math.max(0, Math.sin(elapsed * 7) * smoothGlbMouth * 0.25) : 0);

        const smile = speaking && (emo === "happy" || emo === "excited") ? 0.45 : 0;
        const angry = emo === "angry" ? 0.85 : 0;
        const surp = emo === "surprised" && !speaking ? 0.75 : 0;
        setGlbMorph("mouthSmileLeft", smile);
        setGlbMorph("mouthSmileRight", smile);
        setGlbMorph("mouthSmile", smile * 0.6);
        setGlbMorph("cheekSquintLeft", smile * 0.4);
        setGlbMorph("cheekSquintRight", smile * 0.4);
        setGlbMorph("browDownLeft", angry);
        setGlbMorph("browDownRight", angry);
        setGlbMorph("eyeWideLeft", surp);
        setGlbMorph("eyeWideRight", surp);

        if (glbBones.Head) {
          glbBones.Head.rotation.x += (speaking ? Math.sin(elapsed * 5.0) * 0.045 : 0);
          glbBones.Head.rotation.y += (speaking ? Math.sin(elapsed * 2.2) * 0.06 : 0);
        }
        if (speaking) {
          const gAmp = 0.08 + mOpen * 0.16;
          if (glbBones.LeftForeArm) {
            glbBones.LeftForeArm.rotation.x += Math.sin(elapsed * 3.4) * gAmp;
            glbBones.LeftForeArm.rotation.z += Math.cos(elapsed * 2.7) * gAmp * 0.6;
          }
          if (glbBones.RightForeArm) {
            glbBones.RightForeArm.rotation.x += Math.cos(elapsed * 3.1) * gAmp;
            glbBones.RightForeArm.rotation.z -= Math.sin(elapsed * 2.5) * gAmp * 0.6;
          }
        }
        if (singing && glbBones.Spine1) {
          glbBones.Spine1.rotation.z += Math.sin(elapsed * 4.8) * 0.04;
        }
      } else {
        // Fallback bust animation
        fallbackGroup.position.y = Math.sin(elapsed * 1.6) * 0.02;
        fbHead.rotation.y = Math.sin(elapsed * 0.9) * (speaking ? 0.14 : 0.08);
        fbHead.rotation.x = speaking ? Math.sin(elapsed * 5.0) * 0.05 : 0;
        const openVal = speaking ? Math.max(0.15, mOpen) : 0.06;
        fbMouth.scale.y = 0.2 + openVal * 1.1;
      }

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 320;
      const h = container.clientHeight || 340;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(handleResize);
    ro.observe(container);
    window.addEventListener("resize", handleResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("resize", handleResize);
      renderer.dispose();
    };
  }, [vrmUrl]);

  const glowColor = EMOTION_CSS[emotion] || "#60a5fa";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "flex-end",
        width: "100%",
        height: "100%",
        position: "relative",
        userSelect: "none",
      }}
    >
      {/* Subtitle & Viewer Question Bubble */}
      {showSubtitle && (subtitle || viewerQuestion) && (
        <div
          style={{
            maxWidth: "460px",
            width: "92%",
            marginBottom: "6px",
            padding: "10px 14px",
            borderRadius: "16px",
            background: "rgba(12, 14, 28, 0.9)",
            border: `1.5px solid ${glowColor}`,
            boxShadow: `0 8px 28px rgba(0,0,0,0.55), 0 0 14px ${glowColor}44`,
            backdropFilter: "blur(8px)",
            color: "#ffffff",
            zIndex: 2,
          }}
        >
          {viewerQuestion && (
            <div
              style={{
                fontSize: "12px",
                color: "#b8c0ff",
                marginBottom: "4px",
                display: "flex",
                alignItems: "center",
                gap: "6px",
              }}
            >
              <span
                style={{
                  background: "rgba(124, 92, 255, 0.35)",
                  padding: "2px 7px",
                  borderRadius: "999px",
                  fontWeight: 600,
                }}
              >
                {viewerAuthor || "Chat"}
              </span>
              <span>{viewerQuestion}</span>
            </div>
          )}
          {subtitle && (
            <div style={{ fontSize: "15px", fontWeight: 600, lineHeight: 1.45 }}>
              <span style={{ color: "#ff74b1", marginRight: "6px" }}>{aiName}:</span>
              {subtitle}
            </div>
          )}
        </div>
      )}

      {/* Three.js 3D / VRM Canvas */}
      <div
        ref={mountRef}
        style={{
          width: "100%",
          flex: "1 1 auto",
          minHeight: 0,
          position: "relative",
          overflow: "hidden",
        }}
      />

      {!vrmLoaded && (
        <div
          style={{
            position: "absolute",
            top: "50%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            fontSize: "13px",
            fontWeight: 600,
            color: "#f8fafc",
            background: "rgba(12, 14, 28, 0.88)",
            border: "1px solid rgba(255, 79, 154, 0.55)",
            padding: "8px 14px",
            borderRadius: "12px",
            pointerEvents: "none",
            whiteSpace: "nowrap",
            zIndex: 10,
            minWidth: "180px",
            textAlign: "center",
          }}
        >
          <div>
            {vrmStatus === "loading"
              ? `Loading Zuzuki 3D... ${loadPct}%`
              : showSubtitle
              ? "Realistic 3D සඳහා .vrm model එකක් upload කරන්න"
              : "3D Model load error"}
          </div>
          {vrmStatus === "loading" && (
            <div
              style={{
                marginTop: "6px",
                height: "4px",
                borderRadius: "999px",
                background: "rgba(255,255,255,0.14)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${loadPct}%`,
                  height: "100%",
                  background: "linear-gradient(90deg, #ff4f9a, #38bdf8)",
                  transition: "width 0.2s ease",
                }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
