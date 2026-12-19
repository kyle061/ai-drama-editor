import copy
import json
import math
import sys
from pathlib import Path
from typing import cast
from jsonschema import Draft7Validator
from .edl_types import Edl
SCHEMA_PATH = (Path(sys._MEIPASS) / 'schema/edl.schema.json') if getattr(sys, 'frozen', False) else Path(__file__).resolve().parents[3] / 'packages/edl/schema/edl.schema.json'
SCHEMA = json.loads(SCHEMA_PATH.read_text())
VALIDATOR = Draft7Validator(SCHEMA)
MAX_TIME = 9007199254740991
TICKS_PER_MS = 35280

def validate_edl(value: object) -> Edl:
    VALIDATOR.validate(value)
    doc = cast(Edl, value)
    ids = set()
    def unique(identifier: str) -> None:
        if identifier in ids:
            raise ValueError('duplicate id: ' + identifier)
        ids.add(identifier)
    unique(doc['project']['id'])
    assets = {a['id']: a for a in doc['assets']}
    for asset in doc['assets']:
        unique(asset['id'])
        if asset['uri'] != 'asset://' + asset['id']:
            raise ValueError('asset uri mismatch')
    clips = {c['id']: c for t in doc['tracks'] for c in t['clips']}
    for track in doc['tracks']:
        unique(track['id'])
        end = 0
        for clip in sorted(track['clips'], key=lambda c: c['timelineStart']):
            unique(clip['id'])
            asset = assets.get(clip['assetId'])
            if asset is None:
                raise ValueError('missing asset')
            if clip['sourceStart'] + clip['sourceDuration'] > MAX_TIME or clip['timelineStart'] + clip['timelineDuration'] > MAX_TIME:
                raise ValueError('unsafe time range')
            if asset['type'] != 'image' and clip['sourceStart'] + clip['sourceDuration'] > asset['durationTicks']:
                raise ValueError('source range')
            if (track['type'] == 'audio' and asset['type'] != 'audio' and not asset['hasAudio']) or (track['type'] == 'video' and asset['type'] not in ['video', 'image']):
                raise ValueError('track asset type')
            box = clip.get('box')
            if box and (track['type'] != 'video' or box['x'] + box['w'] > doc['project']['resolution']['width'] or box['y'] + box['h'] > doc['project']['resolution']['height']):
                raise ValueError('box range')
            speed = clip['speed']
            if speed < 0.25 or speed > 4.0:
                raise ValueError('speed range')
            expected_timeline = max(
                1,
                math.floor((clip['sourceDuration'] / TICKS_PER_MS) / speed + 0.5)
                * TICKS_PER_MS,
            )
            if abs(clip['timelineDuration'] - expected_timeline) > TICKS_PER_MS:
                raise ValueError('speed mapping')
            if clip['timelineStart'] < end:
                raise ValueError('overlap')
            end = clip['timelineStart'] + clip['timelineDuration']
            imported = clip.get('importedAudioAssetId')
            if imported and not assets.get(imported, {}).get('hasAudio'):
                raise ValueError('missing imported audio')
            if clip['audioStatus'] == 'imported' and not imported:
                raise ValueError('missing audio binding')
            if clip.get('transitionIn') and clip['transitionIn']['durationTicks'] > clip['timelineDuration']:
                raise ValueError('transition range')
            if clip.get('audioFadeInTicks', 0) + clip.get('audioFadeOutTicks', 0) > clip['timelineDuration']:
                raise ValueError('audio fade range')
    for cue in doc['subtitles']:
        unique(cue['id'])
        if cue.get('clipId'):
            clip = clips.get(cue['clipId'])
            if clip is None or 'absoluteStart' in cue or cue['offsetTicks'] + cue['durationTicks'] > clip['timelineDuration']:
                raise ValueError('subtitle binding')
        elif 'absoluteStart' not in cue or cue['absoluteStart'] + cue['durationTicks'] > MAX_TIME:
            raise ValueError('subtitle range')
    return copy.deepcopy(doc)

def deserialize_edl(text: str) -> Edl:
    return validate_edl(json.loads(text))

def serialize_edl(value: object) -> str:
    return json.dumps(validate_edl(value), ensure_ascii=False, indent=2)
