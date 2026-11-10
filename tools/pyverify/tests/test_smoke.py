import unittest

from pyverify import PROTOCOL_VERSION


class SmokeTest(unittest.TestCase):
    def test_protocol_version(self) -> None:
        self.assertEqual(PROTOCOL_VERSION, 1)


if __name__ == "__main__":
    unittest.main()
