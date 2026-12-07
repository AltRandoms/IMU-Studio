"""Profiles and recordings saved as plain files in the Studio folder."""

import json
import os
import re

import config

NAME_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}$")
FILE_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,100}\.json$")
MAX_PROFILE_BYTES = 200000


def folder(kind):
    path = os.path.join(config.FOLDER, kind)
    os.makedirs(path, exist_ok=True)
    return path


def safe_name(name):
    name = str(name).strip()
    if not NAME_OK.match(name):
        raise ValueError("Use letters, numbers, spaces, dash, underscore or dot, up to 60 characters.")
    return name


def write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f)
    os.replace(tmp, path)


def list_profiles():
    names = []
    for fn in os.listdir(folder("profiles")):
        if fn.endswith(".json") and NAME_OK.match(fn[:-5]):
            names.append(fn[:-5])
    return sorted(names, key=str.lower)


def load_profile(name):
    name = safe_name(name)
    with open(os.path.join(folder("profiles"), name + ".json"), "r") as f:
        return json.load(f)


def save_profile(name, data):
    name = safe_name(name)
    if not isinstance(data, dict):
        raise ValueError("Profile must be an object.")
    if len(json.dumps(data)) > MAX_PROFILE_BYTES:
        raise ValueError("Profile is too large.")
    data["name"] = name
    write_json(os.path.join(folder("profiles"), name + ".json"), data)


def delete_profile(name):
    name = safe_name(name)
    path = os.path.join(folder("profiles"), name + ".json")
    if os.path.exists(path):
        os.remove(path)
