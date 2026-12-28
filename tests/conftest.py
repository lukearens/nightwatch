"""Loaded first, so no test can ever touch a real data folder."""
import os, tempfile
os.environ["DATA_DIR"] = tempfile.mkdtemp()
os.environ["IMAGES_DIR"] = tempfile.mkdtemp()
os.environ["HOME_SUBNET"] = "192.168.1.0/24"
