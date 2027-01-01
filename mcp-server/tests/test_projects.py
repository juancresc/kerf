"""Autosave, revert, and the welcome page's project operations."""
import json

import pytest

from document import DocError, from_native
from store import Store


@pytest.fixture
def store(tmp_path):
    return Store(tmp_path)


def add_rect(store, x=10):
    return store.apply([{"op": "add_element", "tag": "rect", "attrs": {"x": x, "y": 10, "width": 50, "height": 30}}])[0]


def on_disk(tmp_path, file):
    return from_native((tmp_path / file).read_text())


def test_edits_to_a_project_save_themselves(store, tmp_path):
    store.save("a")
    add_rect(store)
    assert store.dirty and not store.tab.unsaved          # due, nothing for the user to do
    store.flush_session()
    assert len(on_disk(tmp_path, "a.kerf").elements) == 1 and not store.dirty
    store.undo()
    store.flush_session()
    assert not on_disk(tmp_path, "a.kerf").elements


def test_drafts_are_not_written_but_survive_a_restart(store, tmp_path):
    add_rect(store)
    store.flush_session()
    assert store.tab.unsaved and not list(tmp_path.glob("*.kerf"))
    assert len(Store(tmp_path).doc.elements) == 1


def test_autosave_never_overwrites_a_file_changed_outside(store, tmp_path):
    store.save("a")
    script = Store(tmp_path / "other")
    add_rect(script), add_rect(script), script.save("a")
    generated = (tmp_path / "other/a.kerf").read_bytes()
    (tmp_path / "a.kerf").write_bytes(generated)          # a generator rewrote it
    add_rect(store)
    store.flush_session()
    assert (tmp_path / "a.kerf").read_bytes() == generated
    assert store.tab.conflict == "changed" and store.tab.unsaved
    with pytest.raises(DocError, match="outside"):
        store.save()
    with pytest.raises(DocError, match="unsaved"):
        store.close()
    with pytest.raises(DocError, match="save or revert"):
        store.delete_file("a")
    store.revert()                                        # loads the script's version
    assert len(store.doc.elements) == 2 and not store.tab.conflict and not store.dirty
    store.undo()
    store.flush_session()                                 # and autosave works again
    assert len(on_disk(tmp_path, "a.kerf").elements) == 1


def test_overwrite_resolves_a_conflict(store, tmp_path):
    store.save("a")
    (tmp_path / "a.kerf").write_text((tmp_path / "a.kerf").read_text() + "\n")
    add_rect(store)
    store.flush_session()
    store.save(overwrite=True)
    assert len(on_disk(tmp_path, "a.kerf").elements) == 1 and not store.tab.conflict


def test_removed_file_is_not_recreated_by_autosave(store, tmp_path):
    store.save("a")
    (tmp_path / "a.kerf").unlink()
    add_rect(store)
    store.flush_session()
    assert store.tab.conflict == "missing" and not (tmp_path / "a.kerf").exists()
    store.save()
    assert (tmp_path / "a.kerf").exists() and not store.tab.conflict


def test_revert_goes_back_to_the_last_deliberate_save(store, tmp_path):
    add_rect(store)
    store.save("a")
    for x in (20, 30):
        add_rect(store, x)
        store.flush_session()
    assert len(on_disk(tmp_path, "a.kerf").elements) == 3
    again = Store(tmp_path)                               # also after a restart
    again.revert()
    again.flush_session()
    assert len(again.doc.elements) == 1 and len(on_disk(tmp_path, "a.kerf").elements) == 1
    again.undo()
    assert len(again.doc.elements) == 3


def test_session_from_before_autosave(store, tmp_path):
    store.save("a")
    store.flush_session()
    f = tmp_path / ".session.json"
    old = json.loads(f.read_text())
    for t in old["tabs"]:
        for k in ("touched", "disk_hash", "checkpointed", "conflict"):
            del t[k]
    f.write_text(json.dumps(old))
    s = Store(tmp_path)
    add_rect(s)
    s.flush_session()
    assert len(on_disk(tmp_path, "a.kerf").elements) == 1


def test_new_project_gets_a_file_and_never_replaces_one(store, tmp_path):
    store.new_project("Mesa: niños / 2", 300, 200)
    assert store.file == "Mesa niños 2.kerf" and store.doc.title == "Mesa: niños / 2" and not store.dirty
    store.new_project("Mesa: niños / 2")
    assert store.file == "Mesa niños 2 2.kerf"
    store.new_project("../..")
    assert store.file == "Untitled.kerf"


def test_projects_lists_files_and_drafts(store, tmp_path):
    assert store.projects() == {"projects": [], "drafts": []}   # the empty startup tab isn't a project
    store.new_project("Desk")
    add_rect(store)
    (tmp_path / "bad.kerf").write_text("nope")
    (tmp_path / "x.svg").write_text("<svg/>")
    store.new()
    add_rect(store)
    p = store.projects()
    assert {x["file"] for x in p["projects"]} == {"Desk.kerf", "bad.kerf"}
    desk = next(x for x in p["projects"] if x["file"] == "Desk.kerf")
    assert desk["name"] == "Desk" and desk["elements"] == 1
    assert [d["tab"] for d in p["drafts"]] == [store.active_id]


def test_rename_open_and_closed_projects(store, tmp_path):
    store.new_project("One")
    store.rename_project("Uno", file="One.kerf")
    store.flush_session()
    assert on_disk(tmp_path, "One.kerf").title == "Uno"
    store.close()
    store.rename_project("Eins", file="One.kerf")
    assert on_disk(tmp_path, "One.kerf").title == "Eins" and store.projects()["projects"][0]["name"] == "Eins"


def test_delete_moves_to_trash_with_the_latest_edit(store, tmp_path):
    store.new_project("One")
    tab = store.active_id
    add_rect(store)
    where = store.delete_file("One.kerf")
    assert tab not in store.tabs and not (tmp_path / "One.kerf").exists()
    assert len(on_disk(tmp_path, where).elements) == 1
    store.flush_session()
    assert not store.projects()["projects"]


def test_thumbnails(store, tmp_path):
    store.new_project("One")
    add_rect(store)
    store.flush_session()
    body, kind = store.thumbnail(file="One.kerf")
    assert kind == "image/svg+xml" and b"non-scaling-stroke" in body
    assert b'viewBox="8.5 8.5 53 33"' in body and body.count(b"viewBox") == 1     # cropped to the part
    store.save_thumbnail(store.active_id, b"\xff\xd8\xff123")
    assert store.thumbnail(file="One.kerf") == (b"\xff\xd8\xff123", "image/jpeg")
    with pytest.raises(DocError):
        store.save_thumbnail(store.active_id, b"<svg/>")
    with pytest.raises(DocError):
        store.thumbnail(file="../One.kerf")
