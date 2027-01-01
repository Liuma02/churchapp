import {
  PHONE_PREFIX, PRODUCTION_LIMITS, graphicConfigSchema, internalOperationSchemas, layerSchema, productionOperationSchemas,
  type AudioChannel, type Camera, type DbOutputs, type DbParsedInput, type Graphic, type GraphicKind, type Layer, type MediaItem, type PairedPhone, type ProductionLibrary, type Recording, type Scene,
} from '@studio/shared';
import { DatabaseError, type Db } from '../connection/open';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
type Operation = keyof typeof productionOperationSchemas | keyof typeof internalOperationSchemas;
type Handlers = { [K in Operation]: (input: DbParsedInput<K>) => DbOutputs[K] };
type Flags<T, K extends keyof T> = Omit<T, K> & Record<K, number>;

const missing = (what: string): never => { throw new DatabaseError('NOT_FOUND', `That ${what} no longer exists.`); };
/** Layers that no longer parse are dropped, so one bad layer cannot stop the scene from opening. */
const readLayers = (json: string): Layer[] => (JSON.parse(json) as unknown[]).flatMap((l) => { const p = layerSchema.safeParse(l); return p.success ? [p.data] : []; });

export function createProductionRepository(db: Db): Handlers {
  const scenes = db.prepare('SELECT id, name, layers_json AS layers FROM scenes ORDER BY position, id');
  const cameras = db.prepare('SELECT id, name, device_id AS deviceId, device_label AS deviceLabel, size, frame_rate AS frameRate, mirror FROM cameras ORDER BY id');
  const graphics = db.prepare('SELECT id, name, kind, config_json AS config FROM graphics ORDER BY id');
  const media = db.prepare('SELECT id, name, kind, file_name AS fileName, original_name AS originalName, size_bytes AS sizeBytes, playable, duration_ms AS durationMs, width, height, created_at AS createdAt FROM media ORDER BY id DESC');
  const audio = db.prepare("SELECT id, kind, name, device_id AS deviceId, device_label AS deviceLabel, gain_db AS gainDb, muted, monitor, low_cut AS lowCut, when_shown AS whenShown, sync_ms AS syncMs FROM audio_channels ORDER BY kind = 'media', id");
  const recordingColumns = 'id, name, path, started_at AS startedAt, duration_ms AS durationMs, size_bytes AS sizeBytes, width, height, status';
  const recordings = db.prepare(`SELECT ${recordingColumns} FROM recordings ORDER BY id DESC LIMIT 1000`);

  const library = (): ProductionLibrary => ({
    scenes: (scenes.all() as Array<{ id: number; name: string; layers: string }>).map((s): Scene => ({ ...s, layers: readLayers(s.layers) })),
    cameras: (cameras.all() as Array<Flags<Camera, 'mirror'>>).map((c) => ({ ...c, mirror: c.mirror === 1 })),
    graphics: (graphics.all() as Array<{ id: number; name: string; kind: GraphicKind; config: string }>).map((g): Graphic => ({ ...g, config: graphicConfigSchema.catch(graphicConfigSchema.parse({})).parse(JSON.parse(g.config)) })),
    media: (media.all() as Array<Omit<MediaItem, 'playable'> & { playable: number | null }>).map((m) => ({ ...m, playable: m.playable === null ? null : m.playable === 1 })),
    audio: (audio.all() as Array<Flags<AudioChannel, 'muted' | 'monitor' | 'lowCut' | 'whenShown'>>).map((a) => ({ ...a, muted: a.muted === 1, monitor: a.monitor === 1, lowCut: a.lowCut === 1, whenShown: a.whenShown === 1 })),
  });
  const listRecordings = (): Recording[] => recordings.all() as Recording[];
  const changed = (what: string, changes: number): ProductionLibrary => (changes === 0 ? missing(what) : library());
  /** Removes something along with the layers and graphics that used it. */
  const removeUsed = db.transaction((table: 'cameras' | 'media', id: number): void => {
    const uses = (l: Layer): boolean => (table === 'cameras' ? l.kind === 'camera' && l.cameraId === id : l.kind === 'media' && l.mediaId === id);
    for (const scene of library().scenes) {
      if (scene.layers.some(uses)) db.prepare(`UPDATE scenes SET layers_json = ?, updated_at = ${NOW} WHERE id = ?`).run(JSON.stringify(scene.layers.filter((l) => !uses(l))), scene.id);
    }
    if (table === 'media') db.prepare("UPDATE graphics SET config_json = json_set(config_json, '$.mediaId', NULL) WHERE json_extract(config_json, '$.mediaId') = ?").run(id);
    if (db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id).changes === 0) missing(table === 'cameras' ? 'camera' : 'file');
  });

  return {
    'production.library': library,
    'scenes.save': db.transaction((i: DbParsedInput<'scenes.save'>) => {
      const layers = JSON.stringify(i.layers);
      if (i.id !== null) return changed('scene', db.prepare(`UPDATE scenes SET name = ?, layers_json = ?, updated_at = ${NOW} WHERE id = ?`).run(i.name, layers, i.id).changes);
      const { count, next } = db.prepare('SELECT count(*) AS count, coalesce(max(position) + 1, 0) AS next FROM scenes').get() as { count: number; next: number };
      if (count >= PRODUCTION_LIMITS.scenes) throw new DatabaseError('TOO_MANY_SCENES', `There can be ${PRODUCTION_LIMITS.scenes} scenes.`);
      db.prepare('INSERT INTO scenes (name, position, layers_json) VALUES (?, ?, ?)').run(i.name, next, layers);
      return library();
    }),
    'scenes.delete': (i) => changed('scene', db.prepare('DELETE FROM scenes WHERE id = ?').run(i.id).changes),
    'scenes.reorder': db.transaction((i: DbParsedInput<'scenes.reorder'>) => {
      const current = library().scenes.map((s) => s.id);
      if (current.length !== i.ids.length || new Set([...current, ...i.ids]).size !== current.length) throw new DatabaseError('STALE_ORDER', 'The scenes changed while they were being moved. Try again.');
      i.ids.forEach((id, position) => db.prepare('UPDATE scenes SET position = ? WHERE id = ?').run(position, id));
      return library();
    }),
    'cameras.save': (i) => {
      const values = [i.name, i.deviceId, i.deviceLabel, i.size, i.frameRate, i.mirror ? 1 : 0];
      if (i.id !== null) return changed('camera', db.prepare('UPDATE cameras SET name = ?, device_id = ?, device_label = ?, size = ?, frame_rate = ?, mirror = ? WHERE id = ?').run(...values, i.id).changes);
      db.prepare('INSERT INTO cameras (name, device_id, device_label, size, frame_rate, mirror) VALUES (?, ?, ?, ?, ?, ?)').run(...values);
      return library();
    },
    'cameras.delete': (i) => { removeUsed('cameras', i.id); return library(); },
    'graphics.save': (i) => {
      const values = [i.name, i.kind, JSON.stringify(i.config)];
      if (i.id !== null) return changed('graphic', db.prepare(`UPDATE graphics SET name = ?, kind = ?, config_json = ?, updated_at = ${NOW} WHERE id = ?`).run(...values, i.id).changes);
      db.prepare('INSERT INTO graphics (name, kind, config_json) VALUES (?, ?, ?)').run(...values);
      return library();
    },
    'graphics.delete': (i) => changed('graphic', db.prepare('DELETE FROM graphics WHERE id = ?').run(i.id).changes),
    'media.rename': (i) => changed('file', db.prepare('UPDATE media SET name = ? WHERE id = ?').run(i.name, i.id).changes),
    'media.describe': (i) => changed('file', db.prepare('UPDATE media SET playable = ?, duration_ms = ?, width = ?, height = ? WHERE id = ?').run(i.playable ? 1 : 0, i.durationMs, i.width, i.height, i.id).changes),
    'media.add': (i) => {
      db.prepare('INSERT INTO media (name, kind, file_name, original_name, size_bytes) VALUES (?, ?, ?, ?, ?)').run(i.name, i.kind, i.fileName, i.originalName, i.sizeBytes);
      return library();
    },
    'media.remove': (i) => { removeUsed('media', i.id); return library(); },
    'audio.save': (i) => {
      const flags = [i.gainDb, i.muted ? 1 : 0, i.monitor ? 1 : 0, i.lowCut ? 1 : 0, i.whenShown ? 1 : 0, i.syncMs];
      if (i.id !== null) return changed('channel', db.prepare('UPDATE audio_channels SET name = ?, device_id = ?, device_label = ?, gain_db = ?, muted = ?, monitor = ?, low_cut = ?, when_shown = ?, sync_ms = ? WHERE id = ?').run(i.name, i.deviceId, i.deviceLabel, ...flags, i.id).changes);
      db.prepare("INSERT INTO audio_channels (kind, name, device_id, device_label, gain_db, muted, monitor, low_cut, when_shown, sync_ms) VALUES ('input', ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(i.name, i.deviceId, i.deviceLabel, ...flags);
      return library();
    },
    'audio.delete': (i) => changed('channel', db.prepare("DELETE FROM audio_channels WHERE id = ? AND kind = 'input'").run(i.id).changes),
    'recordings.list': listRecordings,
    'recordings.rename': (i) => { if (db.prepare('UPDATE recordings SET name = ? WHERE id = ?').run(i.name, i.id).changes === 0) missing('recording'); return listRecordings(); },
    'recordings.start': (i) => db.prepare(`INSERT INTO recordings (name, path, width, height, status) VALUES (?, ?, ?, ?, 'recording') RETURNING ${recordingColumns}`).get(i.name, i.path, i.width, i.height) as Recording,
    'recordings.finish': (i) => { db.prepare('UPDATE recordings SET status = ?, duration_ms = ?, size_bytes = ? WHERE id = ?').run(i.status, i.durationMs, i.sizeBytes, i.id); return listRecordings(); },
    'phones.list': () => db.prepare('SELECT id, name, platform, secret_hash AS secretHash, last_seen AS lastSeen FROM phones ORDER BY id').all() as PairedPhone[],
    // A paired phone is a camera and a microphone at once, so both can be used like any other.
    'phones.add': db.transaction((i: DbParsedInput<'phones.add'>) => {
      const phone = db.prepare('INSERT INTO phones (name, platform, secret_hash) VALUES (?, ?, ?) RETURNING id, name, platform, secret_hash AS secretHash, last_seen AS lastSeen').get(i.name, i.platform, i.secretHash) as PairedPhone;
      db.prepare("INSERT INTO cameras (name, device_id, device_label, size, frame_rate, mirror) VALUES (?, ?, ?, '1280x720', 30, 0)").run(i.name, `${PHONE_PREFIX}${phone.id}`, i.name);
      db.prepare("INSERT INTO audio_channels (kind, name, device_id, device_label) VALUES ('input', ?, ?, ?)").run(i.name, `${PHONE_PREFIX}${phone.id}`, i.name);
      return phone;
    }),
    'phones.seen': (i) => { db.prepare(`UPDATE phones SET last_seen = ${NOW} WHERE id = ?`).run(i.id); return null; },
    'phones.remove': db.transaction((i: DbParsedInput<'phones.remove'>) => {
      for (const { id } of db.prepare('SELECT id FROM cameras WHERE device_id = ?').all(`${PHONE_PREFIX}${i.id}`) as Array<{ id: number }>) removeUsed('cameras', id);
      db.prepare('DELETE FROM audio_channels WHERE device_id = ?').run(`${PHONE_PREFIX}${i.id}`);
      db.prepare('DELETE FROM phones WHERE id = ?').run(i.id);
      return library();
    }),
    'recordings.remove': (i) => { db.prepare('DELETE FROM recordings WHERE id = ?').run(i.id); return listRecordings(); },
  };
}
