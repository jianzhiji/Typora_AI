import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
from backend import core, documents


class DocumentTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        env = patch.dict(os.environ, APPDATA=str(self.root / 'profile'))
        env.start()
        self.addCleanup(env.stop)
        self.note = self.root / 'A.md'

    def test_versions_conflict_and_restore(self):
        p = self.note
        p.write_bytes(b'first\r\n')
        start = documents.read(p)
        documents.save({**start, 'content': 'second\n'})
        self.assertEqual(p.read_bytes(), b'second\r\n')
        self.assertTrue(documents.save(start)['conflict'])
        self.assertEqual(p.read_bytes(), b'second\r\n')
        key = documents.versions(p)['items'][0]['id']
        history = documents.versions(p, key, 'second\n')
        self.assertIn('-first', history['diff'])
        retry = documents.read(p)
        p.unlink()
        self.assertTrue(documents.save(retry)['conflict'])
        self.assertFalse(p.exists())
        for i in range(33):
            documents.save(dict(path=str(p), content=str(i)))
        self.assertEqual(len(documents.versions(p)['items']), 30)

    def test_encodings(self):
        for enc in documents.ENCODINGS:
            self.note.write_bytes('中文'.encode(enc))
            info = documents.read(self.note)
            self.assertEqual(info['content'], '中文')
            self.assertEqual(documents.read(self.note, enc)['content'], '中文')
            if enc == 'gbk':
                with self.assertRaises(ValueError):
                    documents.save({**info, 'content': '😊'})
                self.assertEqual(self.note.read_bytes(), '中文'.encode(enc))

    def test_images_copy_rename_export(self):
        p = self.note
        root = p.with_suffix('.assets')
        root.mkdir()
        (root / 'a b.png').write_bytes(b'new')
        (root / 'unused.png').write_bytes(b'unused')
        text = ('![图](A.assets/a%20b.png)\n\n<img src="A.assets/a%20b.png" width="80">\n\n'
                '![x](missing.png)\n\n' + chr(96)*3 + '\n![x](code.png)\n' + chr(96)*3 + '\n')
        p.write_text(text, encoding='utf-8')
        report = documents.images(p, text)
        self.assertEqual(report['count'], 1)
        self.assertEqual(report['missing'], ['missing.png'])
        self.assertEqual(report['unused'], [str(Path('A.assets/unused.png'))])
        b = p.with_name('B.md')
        b.with_suffix('.assets').mkdir()
        existing = self.root / 'B.assets/a b.png'
        existing.write_bytes(b'old')
        documents.save(dict(path=str(b), source=str(p), content=text))
        self.assertEqual(existing.read_bytes(), b'old')
        self.assertEqual(documents.read(b)['content'].count('B.assets/a%20b-1.png'), 2)
        documents.rename(str(p), 'C.md')
        self.assertEqual(documents.read(self.root / 'C.md')['content'].count('C.assets/a%20b.png'), 2)
        self.assertTrue((root / 'a b.png').exists())
        doc = core.build_export_html('<img src="C.assets/a%20b.png">', 'test', doc_dir=str(self.root))
        self.assertIn('src="data:image/png;base64,bmV3"', doc)

    def test_search_preserves_line_boundaries_and_case(self):
        folder = self.root / '开发记录'
        folder.mkdir()
        note = folder / 'nested.md'
        note.write_text('First\nHELLO 中文\nend\n', encoding='utf-8')
        for query in ['hello', '中文']:
            hits = core.search_files(self.root, query)['results']
            self.assertEqual([(h['rel'], h['line']) for h in hits], [('开发记录/nested.md', 2)])
        self.assertFalse(core.search_files(self.root, 'hello', case_sensitive=True)['results'])
        self.assertEqual(core.search_files(self.root, '^HELLO 中文$', use_regex=True)['results'][0]['line'], 2)
        self.assertFalse(core.search_files(self.root, 'HELLO.*end', use_regex=True)['results'])

    def test_session_and_search_invalidation(self):
        data = dict(sessionTabs=[dict(content='草稿',view={'top':55})])
        documents.session(data)
        self.assertEqual(documents.session(), data)
        self.note.write_bytes('标题\n测试'.encode('utf-16'))
        self.assertEqual(core.search_files(self.root, '测试')['results'][0]['line'], 2)
        self.note.write_text('x'*200+'123456')
        self.assertFalse(core.search_files(self.root, '测试')['results'])
        result = core.search_files(self.root, r'\d+', use_regex=True)['results'][0]
        self.assertEqual(result['column'], 201)
        self.assertIn('123456', result['text'])


if __name__ == '__main__':
    unittest.main()
