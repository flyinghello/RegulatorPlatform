import re

from fastapi.testclient import TestClient

from server.app.main import app


def test_frontend_shell_is_revalidated_after_deployments():
    with TestClient(app) as client:
        root = client.get("/")
        index = client.get("/index.html")
        asset_path = re.search(r'src="([^" ]+\.js)"', root.text)
        assert asset_path
        asset = client.get(asset_path.group(1))

    assert root.status_code == 200
    assert index.status_code == 200
    assert asset.status_code == 200
    assert root.headers["cache-control"] == "no-cache"
    assert index.headers["cache-control"] == "no-cache"
    assert asset.headers.get("cache-control") != "no-cache"
