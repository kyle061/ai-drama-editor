// Generated from edl.schema.json.
export const schema = {
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "https://auto-studio.local/schema/edl-2.0.0.json",
  "title": "AI Auto Studio EDL 2.0.0",
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "schemaVersion": {
      "type": "string",
      "const": "2.0.0"
    },
    "project": {
      "$ref": "#/$defs/Project"
    },
    "assets": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/Asset"
      },
      "maxItems": 10000
    },
    "tracks": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/Track"
      },
      "maxItems": 10000
    },
    "subtitles": {
      "type": "array",
      "items": {
        "$ref": "#/$defs/Subtitle"
      },
      "maxItems": 10000
    },
    "render": {
      "$ref": "#/$defs/Render"
    }
  },
  "required": [
    "schemaVersion",
    "project",
    "assets",
    "tracks",
    "subtitles",
    "render"
  ],
  "$defs": {
    "Box": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "x": {
          "type": "number",
          "minimum": 0,
          "maximum": 7680
        },
        "y": {
          "type": "number",
          "minimum": 0,
          "maximum": 7680
        },
        "w": {
          "type": "number",
          "minimum": 2,
          "maximum": 7680
        },
        "h": {
          "type": "number",
          "minimum": 2,
          "maximum": 7680
        }
      },
      "required": [
        "x",
        "y",
        "w",
        "h"
      ]
    },
    "FrameRate": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "numerator": {
          "type": "integer",
          "minimum": 1,
          "maximum": 1000000
        },
        "denominator": {
          "type": "integer",
          "minimum": 1,
          "maximum": 1000000
        }
      },
      "required": [
        "numerator",
        "denominator"
      ]
    },
    "Resolution": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "width": {
          "type": "integer",
          "minimum": 1,
          "maximum": 16384
        },
        "height": {
          "type": "integer",
          "minimum": 1,
          "maximum": 16384
        }
      },
      "required": [
        "width",
        "height"
      ]
    },
    "Timebase": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "ticksPerSecond": {
          "type": "integer",
          "const": 35280000
        }
      },
      "required": [
        "ticksPerSecond"
      ]
    },
    "Project": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 100
        },
        "revision": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "frameRate": {
          "$ref": "#/$defs/FrameRate"
        },
        "resolution": {
          "$ref": "#/$defs/Resolution"
        },
        "timebase": {
          "$ref": "#/$defs/Timebase"
        }
      },
      "required": [
        "id",
        "name",
        "revision",
        "frameRate",
        "resolution",
        "timebase"
      ]
    },
    "Asset": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "type": {
          "type": "string",
          "enum": [
            "video",
            "audio",
            "image",
            "subtitle"
          ]
        },
        "uri": {
          "type": "string",
          "pattern": "^asset://[^/]+$",
          "maxLength": 210
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 1000
        },
        "durationTicks": {
          "type": "integer",
          "minimum": 1,
          "maximum": 9007199254740991
        },
        "hasAudio": {
          "type": "boolean"
        },
        "status": {
          "type": "string",
          "enum": [
            "ready",
            "missing",
            "unsupported",
            "damaged"
          ]
        }
      },
      "required": [
        "id",
        "type",
        "uri",
        "name",
        "durationTicks",
        "hasAudio",
        "status"
      ]
    },
    "Transition": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "enum": [
            "fade",
            "flash"
          ]
        },
        "durationTicks": {
          "type": "integer",
          "minimum": 1,
          "maximum": 9007199254740991
        }
      },
      "required": [
        "type",
        "durationTicks"
      ]
    },
    "TransitionOut": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "const": "fade"
        },
        "durationTicks": {
          "type": "integer",
          "minimum": 1,
          "maximum": 9007199254740991
        }
      },
      "required": [
        "type",
        "durationTicks"
      ]
    },
    "ClipFilter": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "preset": {
          "type": "string",
          "enum": [
            "none",
            "cinema",
            "suspense",
            "warm",
            "cool",
            "bw"
          ]
        },
        "brightness": {
          "type": "number",
          "minimum": -1,
          "maximum": 1
        },
        "contrast": {
          "type": "number",
          "minimum": 0,
          "maximum": 3
        },
        "saturation": {
          "type": "number",
          "minimum": 0,
          "maximum": 3
        }
      },
      "required": [
        "preset"
      ]
    },
    "Clip": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "assetId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "timelineStart": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "timelineDuration": {
          "type": "integer",
          "minimum": 1,
          "maximum": 9007199254740991
        },
        "sourceStart": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "sourceDuration": {
          "type": "integer",
          "minimum": 1,
          "maximum": 9007199254740991
        },
        "speed": {
          "type": "number",
          "minimum": 0.25,
          "maximum": 4
        },
        "volume": {
          "type": "number",
          "minimum": 0,
          "maximum": 2
        },
        "audioFadeInTicks": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "audioFadeOutTicks": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "cropX": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "cropY": {
          "type": "number",
          "minimum": 0,
          "maximum": 1
        },
        "locked": {
          "type": "boolean"
        },
        "mustKeep": {
          "type": "boolean"
        },
        "audioStatus": {
          "type": "string",
          "enum": [
            "native",
            "imported",
            "none"
          ]
        },
        "importedAudioAssetId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "transitionIn": {
          "$ref": "#/$defs/Transition"
        },
        "transitionOut": {
          "$ref": "#/$defs/TransitionOut"
        },
        "filter": {
          "$ref": "#/$defs/ClipFilter"
        },
        "shotId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "box": {
          "$ref": "#/$defs/Box"
        }
      },
      "required": [
        "id",
        "assetId",
        "timelineStart",
        "timelineDuration",
        "sourceStart",
        "sourceDuration",
        "speed",
        "volume",
        "cropX",
        "cropY",
        "locked",
        "mustKeep",
        "audioStatus"
      ]
    },
    "Track": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "type": {
          "type": "string",
          "enum": [
            "video",
            "audio"
          ]
        },
        "name": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "order": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "muted": {
          "type": "boolean"
        },
        "locked": {
          "type": "boolean"
        },
        "clips": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/Clip"
          },
          "maxItems": 10000
        }
      },
      "required": [
        "id",
        "type",
        "name",
        "order",
        "muted",
        "locked",
        "clips"
      ]
    },
    "TechFlow": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "nodes": {
          "type": "array",
          "minItems": 1,
          "maxItems": 5,
          "items": {
            "type": "string",
            "minLength": 1,
            "maxLength": 28
          }
        },
        "firstStep": {
          "type": "integer",
          "minimum": 1,
          "maximum": 20
        },
        "accentColor": {
          "type": "string",
          "pattern": "^#[a-fA-F0-9]{6}$"
        },
        "strokeWidth": {
          "type": "number",
          "minimum": 1.5,
          "maximum": 6
        },
        "speed": {
          "type": "number",
          "minimum": 0.5,
          "maximum": 2.5
        }
      },
      "required": [
        "nodes",
        "firstStep",
        "accentColor",
        "strokeWidth",
        "speed"
      ]
    },
    "CueStyle": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "fontFamily": {
          "type": "string",
          "maxLength": 30000
        },
        "fontSize": {
          "type": "number",
          "minimum": 1,
          "maximum": 1000
        },
        "color": {
          "type": "string",
          "maxLength": 30000
        },
        "background": {
          "type": "string",
          "maxLength": 30000
        },
        "position": {
          "type": "string",
          "enum": [
            "bottom",
            "top",
            "center"
          ]
        },
        "maxLines": {
          "type": "integer",
          "minimum": 1,
          "maximum": 20
        },
        "animation": {
          "type": "string",
          "enum": [
            "fade-in",
            "tech-line",
            "tech-flow"
          ]
        },
        "techFlow": {
          "$ref": "#/$defs/TechFlow"
        }
      },
      "required": [
        "fontFamily",
        "fontSize",
        "color",
        "background",
        "position",
        "maxLines"
      ],
      "if": {
        "properties": {
          "animation": {
            "const": "tech-flow"
          }
        },
        "required": [
          "animation"
        ]
      },
      "then": {
        "properties": {
          "position": {
            "const": "top"
          }
        },
        "required": [
          "techFlow"
        ]
      },
      "else": {
        "not": {
          "required": [
            "techFlow"
          ]
        }
      }
    },
    "Subtitle": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "id": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "groupId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "clipId": {
          "type": "string",
          "minLength": 1,
          "maxLength": 200
        },
        "offsetTicks": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "absoluteStart": {
          "type": "integer",
          "minimum": 0,
          "maximum": 9007199254740991
        },
        "durationTicks": {
          "type": "integer",
          "minimum": 1,
          "maximum": 9007199254740991
        },
        "language": {
          "type": "string",
          "minLength": 2,
          "maxLength": 12
        },
        "role": {
          "type": "string",
          "enum": [
            "source",
            "translation"
          ]
        },
        "text": {
          "type": "string",
          "maxLength": 30000
        },
        "manualProof": {
          "type": "boolean"
        },
        "stale": {
          "type": "boolean"
        },
        "uncertain": {
          "type": "boolean"
        },
        "origin": {
          "type": "string",
          "enum": [
            "auto",
            "manual",
            "import"
          ]
        },
        "quality": {
          "type": "string",
          "enum": [
            "translated",
            "pending",
            "source"
          ]
        },
        "style": {
          "$ref": "#/$defs/CueStyle"
        }
      },
      "required": [
        "id",
        "groupId",
        "offsetTicks",
        "durationTicks",
        "language",
        "role",
        "text",
        "manualProof",
        "stale",
        "uncertain",
        "origin",
        "quality"
      ]
    },
    "Render": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "subtitleMode": {
          "type": "string",
          "enum": [
            "sidecar",
            "burn-in"
          ]
        },
        "format": {
          "type": "string",
          "const": "mp4"
        },
        "videoCodec": {
          "type": "string",
          "const": "h264"
        },
        "audioCodec": {
          "type": "string",
          "const": "aac"
        }
      },
      "required": [
        "format",
        "videoCodec",
        "audioCodec"
      ]
    },
    "SetSpeedCommand": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "const": "setSpeed"
        },
        "clipId": {
          "type": "string",
          "minLength": 1
        },
        "speed": {
          "type": "number",
          "minimum": 0.25,
          "maximum": 4
        },
        "overrideLock": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "clipId",
        "speed"
      ]
    },
    "SetFilterCommand": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "const": "setFilter"
        },
        "clipId": {
          "type": "string",
          "minLength": 1
        },
        "filter": {
          "$ref": "#/$defs/ClipFilter"
        },
        "overrideLock": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "clipId",
        "filter"
      ]
    },
    "CloseGapsCommand": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "const": "closeGaps"
        },
        "track": {
          "type": "string",
          "enum": [
            "video",
            "audio"
          ]
        },
        "overrideLock": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "track"
      ]
    },
    "ReplaceTrackClipsCommand": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "const": "replaceTrackClips"
        },
        "track": {
          "type": "string",
          "enum": [
            "video",
            "audio"
          ]
        },
        "clips": {
          "type": "array",
          "items": {
            "$ref": "#/$defs/Clip"
          },
          "maxItems": 10000
        },
        "overrideLock": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "track",
        "clips"
      ]
    },
    "SetTransitionOutCommand": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "type": {
          "type": "string",
          "const": "setTransitionOut"
        },
        "clipId": {
          "type": "string",
          "minLength": 1
        },
        "transition": {
          "$ref": "#/$defs/TransitionOut"
        },
        "overrideLock": {
          "type": "boolean"
        }
      },
      "required": [
        "type",
        "clipId",
        "transition"
      ]
    }
  }
} as const;
