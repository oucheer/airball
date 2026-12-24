/**
 * 极简物理世界（cannon-es）：篮球 Rigidbody + 地面 + 篮筐/篮板/支柱碰撞体。
 * 不包含任何完整球场/环境资产。
 */
import * as CANNON from '../../vendor/cannon-es.js';

export class PhysicsWorld {
  constructor(basketballConfig) {
    this.cfg = basketballConfig;
    const ballCfg = basketballConfig.ball;
    const stageCfg = basketballConfig.stage;
    this.world = new CANNON.World({ gravity: new CANNON.Vec3(0, Number(stageCfg.gravity ?? -9.81), 0) });
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = false;
    this.fixedTimestep = Number(stageCfg.fixed_timestep ?? 1 / 120);
    this.maxSubSteps = Number(stageCfg.max_substeps ?? 8);
    this._accumulator = 0;

    this.ballMaterial = new CANNON.Material('ball');
    this.surfaceMaterial = new CANNON.Material('surface');
    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.ballMaterial, this.surfaceMaterial, {
        friction: Number(ballCfg.friction ?? 0.4),
        restitution: Number(ballCfg.restitution ?? 0.62),
      }),
    );
    this.world.defaultContactMaterial.friction = Number(ballCfg.friction ?? 0.4);
    this.world.defaultContactMaterial.restitution = Number(ballCfg.restitution ?? 0.62);

    this.ballRadius = Number(ballCfg.radius ?? 0.12);
    this.rimBodies = [];
    this.hoopBodies = [];
    this._buildFloor();
    this._buildHoop();
    this._buildBall();
  }

  _buildFloor() {
    const ballCfg = this.cfg.ball;
    const floor = new CANNON.Body({
      mass: 0,
      material: this.surfaceMaterial,
      shape: new CANNON.Plane(),
    });
    floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    floor.position.set(0, Number(ballCfg.floor_y ?? 0), 0);
    floor.userData = { kind: 'floor' };
    this.world.addBody(floor);
    this.floorBody = floor;
  }

  _buildHoop() {
    const hoop = this.cfg.hoop;
    const [cx, cy, cz] = hoop.rim_center;
    const segments = Math.max(8, Math.round(Number(hoop.rim_segments ?? 16)));
    for (let i = 0; i < segments; i += 1) {
      const a = (i / segments) * Math.PI * 2;
      const body = new CANNON.Body({
        mass: 0,
        material: this.surfaceMaterial,
        shape: new CANNON.Sphere(Number(hoop.rim_tube_radius ?? 0.022)),
      });
      body.position.set(cx + Math.cos(a) * Number(hoop.rim_radius), cy, cz + Math.sin(a) * Number(hoop.rim_radius));
      body.userData = { kind: 'rim' };
      this.world.addBody(body);
      this.rimBodies.push(body);
      this.hoopBodies.push(body);
    }
    // 篮板
    const backboard = new CANNON.Body({
      mass: 0,
      material: this.surfaceMaterial,
      shape: new CANNON.Box(
        new CANNON.Vec3(Number(hoop.backboard_width) / 2, Number(hoop.backboard_height) / 2, 0.03),
      ),
    });
    backboard.position.set(
      cx,
      Number(hoop.backboard_bottom_y) + Number(hoop.backboard_height) / 2,
      Number(hoop.backboard_z),
    );
    backboard.userData = { kind: 'backboard' };
    this.world.addBody(backboard);
    this.backboardBody = backboard;
    this.hoopBodies.push(backboard);
    // 支柱（篮板后方）
    const pole = new CANNON.Body({
      mass: 0,
      material: this.surfaceMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(0.06, 1.6, 0.06)),
    });
    pole.position.set(cx, 1.6, Number(hoop.backboard_z) + 0.14);
    pole.userData = { kind: 'pole' };
    this.world.addBody(pole);
    this.poleBody = pole;
    this.hoopBodies.push(pole);
  }

  _buildBall() {
    const ballCfg = this.cfg.ball;
    const body = new CANNON.Body({
      mass: Number(ballCfg.mass ?? 0.62),
      material: this.ballMaterial,
      shape: new CANNON.Sphere(this.ballRadius),
      linearDamping: Number(ballCfg.linear_damping ?? 0.01),
      angularDamping: Number(ballCfg.angular_damping ?? 0.12),
      position: new CANNON.Vec3(0, 1.15, 0),
    });
    body.type = CANNON.Body.KINEMATIC;
    body.allowSleep = false;
    body.updateMassProperties();
    this.world.addBody(body);
    this.ballBody = body;
    const lastImpact = new Map();
    body.addEventListener('collide', ({ body: surface, contact }) => {
      const kind = surface.userData?.kind;
      if (!kind || !this.onImpact || body.type !== CANNON.Body.DYNAMIC) return;
      const speed = Math.abs(contact.getImpactVelocityAlongNormal());
      if (speed < 0.25 || this.world.time - (lastImpact.get(kind) ?? -1) < 0.055) return;
      lastImpact.set(kind, this.world.time);
      const { x, y, z } = body.position;
      this.onImpact({ kind, speed, position: { x, y, z } });
    });
  }

  setBallDynamic() {
    const body = this.ballBody;
    body.type = CANNON.Body.DYNAMIC;
    body.mass = Number(this.cfg.ball.mass ?? 0.62);
    body.updateMassProperties();
    body.allowSleep = false;
    body.wakeUp();
    body.aabbNeedsUpdate = true;
  }

  setBallKinematic() {
    const body = this.ballBody;
    body.type = CANNON.Body.KINEMATIC;
    body.velocity.setZero();
    body.angularVelocity.setZero();
    body.wakeUp();
    body.aabbNeedsUpdate = true;
  }

  /** 固定步长推进；返回执行的子步数。 */
  step(dt) {
    const clamped = Math.max(0, Math.min(0.1, Number(dt) || 0));
    this._accumulator += clamped;
    let steps = 0;
    while (this._accumulator >= this.fixedTimestep && steps < this.maxSubSteps) {
      this.world.step(this.fixedTimestep);
      this._accumulator -= this.fixedTimestep;
      steps += 1;
    }
    if (steps >= this.maxSubSteps) this._accumulator = 0;
    return steps;
  }
}
