"""Offline tests for the deposit sequence. Contains no authentication material."""
from hashlib import md5
from pathlib import Path
from unittest import TestCase, main
from unittest.mock import Mock, patch

import zenodo_draft as z


class Draft(TestCase):
    def setUp(self):
        self.archive = Mock(spec=Path)
        self.archive.name = 'Fireline-Atlas-' + z.TAG + '.zip'
        self.archive.read_bytes.return_value = b'example'
        self.draft = dict(metadata=z.metadata(), state='unsubmitted', id=123,
                          submitted=False, conceptrecid=(z.S['concept'].split('.')[-1] or '987'), links={'bucket':z.API + '/bucket'})
        self.verified = dict(self.draft, files=[dict(filename=self.archive.name,
                             checksum=md5(b'example', usedforsecurity=False).hexdigest())])

    @patch.object(z, 'call')
    def test_resume(self, api):
        api.side_effect = [self.verified, self.verified]
        z.stage(self.archive, resume=123)
        self.assertEqual([c.args[0] for c in api.call_args_list], ['GET','GET'])

    @patch.object(z, 'call')
    def test_stop_on_duplicate(self, api):
        api.return_value = [self.draft]
        with patch.dict(z.S, concept='', doi=''), self.assertRaises(ValueError):
            z.stage(self.archive)
        self.assertEqual(api.call_count, 1)

    @patch.object(z, 'call')
    def test_reject_unexpected_file(self, api):
        api.return_value = dict(self.draft, files=[{'filename':'another-project.zip'}])
        with self.assertRaises(ValueError):
            z.stage(self.archive, resume=123)
        self.assertEqual(api.call_count, 1)

    @patch.object(z, 'call')
    def test_future_version(self, api):
        with patch.dict(z.S, concept='10.5281/zenodo.'+self.draft['conceptrecid']):
            prior = dict(self.draft, submitted=True, metadata=dict(z.metadata(),version='0.9.0'))
            inherited = dict(self.draft, files=[dict(filename='Fireline-Atlas-v0.9.0.zip',id=888)])
            api.side_effect = [prior, {'links':{'latest_draft':z.API+'/123'}}, inherited,
                               inherited, {}, {}, self.verified]
            z.stage(self.archive, previous=100)
        self.assertEqual([c.args[0] for c in api.call_args_list],
                         ['GET','POST','GET','PUT','DELETE','PUT','GET'])
        self.assertEqual(api.call_args_list[4].args[1], z.API+'/123/files/888')
        self.assertFalse(any('publish' in c.args[1] for c in api.call_args_list))


if __name__ == '__main__':
    main()
