import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch
from xmlrpc.client import Fault

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'app'))
from backend import blog


class BlogTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.doc = Path(tmp.name) / 'Q5 & CAN.md'
        self.doc.write_text('磁盘原文', encoding='utf-8')
        cfg = dict(blog_id='example', username='user', password='private-test',
                   blog_url='https://rpc.cnblogs.com/metaweblog/example',
                   categories=['开发'], publish=False)
        self.uploader = blog.BlogUploader()
        self.server = MagicMock()
        self.rpc = self.server.metaWeblog
        self.rpc.getRecentPosts.return_value = []
        self.conn = MagicMock()
        self.conn.__enter__.return_value = self.server
        for mocked in (patch.object(blog, 'load_config', return_value=cfg),
                       patch.object(blog, 'connect', return_value=self.conn)):
            mocked.start()
            self.addCleanup(mocked.stop)

    def prepare(self, content='未保存的文字'):
        return self.uploader.run('prepare', dict(path=str(self.doc), content=content))

    def test_create_draft_with_images(self):
        folder = self.doc.with_suffix('.assets')
        folder.mkdir()
        image = folder / '1 (测试).png'
        image.write_bytes(b'png')
        self.rpc.newMediaObject.return_value = {'url': 'https://img.cnblogs.com/1.png'}
        text = ('![图](Q5%20%26%20CAN.assets/1%20%28测试%29.png)\n'
                '<img width="130" src="Q5 &amp; CAN.assets/1 (测试).png">\n'
                '![remote](https://example.org/image.png)\n'
                '~~~md\n![sample](absent.png)\n~~~\n')
        plan = self.prepare(text)
        self.assertNotIn('private-test', repr(plan))
        self.assertEqual(len(plan['images']), 1)
        self.rpc.newMediaObject.assert_not_called()
        self.rpc.newPost.assert_not_called()
        self.uploader.run('send', plan)
        self.rpc.newMediaObject.assert_called_once()
        args = self.rpc.newPost.call_args.args
        self.assertFalse(args[-1])
        self.assertEqual(args[-2]['categories'], ['[Markdown]', '开发'])
        self.assertEqual(args[-2]['title'], self.doc.stem)
        self.assertEqual(args[-2]['description'].count('https://img.cnblogs.com/1.png'), 2)
        self.assertIn('![sample](absent.png)', args[-2]['description'])
        self.assertEqual(self.doc.read_text(encoding='utf-8'), '磁盘原文')
        with self.assertRaises(blog.BlogError):
            self.uploader.run('send', plan)

    def test_update_preserves_metadata(self):
        self.rpc.getRecentPosts.return_value = [dict(title='Q5 &amp; CAN', postid='42')]
        self.rpc.getPost.return_value = dict(mt_excerpt='摘要', mt_keywords='旧标签', categories=['原分类'])
        plan = self.prepare()
        self.assertTrue(plan['update'])
        self.uploader.run('send', dict(ticket=plan['ticket'], publish=True))
        args = self.rpc.editPost.call_args.args
        self.assertEqual(args[0], '42')
        self.assertTrue(args[-1])
        self.assertEqual(args[-2]['description'], '未保存的文字')
        self.assertEqual(args[-2]['mt_excerpt'], '摘要')
        self.assertEqual(args[-2]['mt_keywords'], '旧标签')
        self.assertEqual(args[-2]['categories'], ['原分类'])
        self.rpc.newPost.assert_not_called()

    def test_never_silently_publish(self):
        self.rpc.getRecentPosts.return_value = [dict(title=self.doc.stem, postid='5')]
        self.rpc.getPost.return_value = {}
        self.rpc.editPost.side_effect = Fault(1, 'published post can not be saved as draft private-test')
        plan = self.prepare()
        with self.assertRaises(blog.BlogError) as error:
            self.uploader.run('send', plan)
        self.assertNotIn('private-test',str(error.exception))
        self.rpc.editPost.assert_called_once()
        self.assertFalse(self.rpc.editPost.call_args.args[-1])

    def test_cancel_and_missing_file(self):
        with self.assertRaises(blog.BlogError):
            self.prepare('![图片](missing.png)')
        self.rpc.getRecentPosts.assert_not_called()
        plan = self.prepare()
        self.uploader.run('cancel', plan)
        with self.assertRaises(blog.BlogError):
            self.uploader.run('send', plan)
        self.rpc.newPost.assert_not_called()
        self.rpc.editPost.assert_not_called()
