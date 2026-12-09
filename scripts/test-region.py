"""Optional integration tests, run with the dependencies in plan-region.py."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

HERE=Path(__file__).resolve().parent
EXAMPLE=json.loads((HERE.parent/'fixtures/loop-region.json').read_text())

class RegionPipeline(unittest.TestCase):
    def run_job(self,job,iterations=5):
        with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as directory:
            inp=Path(directory)/'case.json';out=inp.with_name('verified.json');inp.write_text(json.dumps(job))
            p=subprocess.run([sys.executable,str(HERE/'plan-region.py'),str(inp),'--out',str(out),'--iterations',str(iterations)],
                stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,timeout=40)
            self.assertIn(p.returncode,[0,2],p.stderr);return json.loads(out.read_text())
    def test_unknown_layout_whole_pipeline(self):
        r=self.run_job(EXAMPLE)
        self.assertEqual(r['solverStatus'],'feasible')
        self.assertEqual(r['stats']['tiles'],5);self.assertEqual(r['stats']['turns'],7)
        self.assertEqual([s['distance'] for s in r['segments']],[12]*7+[22])
        self.assertEqual(r['check']['triggers'],9);self.assertTrue(r['check']['controlsReplayed']);self.assertTrue(r['check']['bodyInRegion'])
        self.assertGreater(r['pipeline']['w9Calls'],0);self.assertGreater(r['pipeline']['cpSatStatuses']['OPTIMAL'],0)
        self.assertEqual(r['pipeline']['repairs'],5)
        self.assertIsNotNone(r['pipeline']['alnsWeights'])
    def test_custom_waypoints_remain_fixed_and_locked_tile_survives(self):
        job={**EXAMPLE,'designerLayout':{'form':'custom','schema_version':1,'cells':107,
             'waypoints':[[0,0],[12,0],[12,12],[0,12],[0,0],[12,0],[12,12],[0,12],[0,0],[0,-10]]},
             'lockedTiles':[{'id':57,'pitch':0,'x':5,'y':-2}]}
        r=self.run_job(job);self.assertEqual(r['stats']['tiles'],5)
        self.assertIn(job['lockedTiles'][0],r['tiles']);self.assertEqual(r['pipeline']['repairs'],0)
    def test_hard_limit_is_never_relaxed(self):
        r=self.run_job({**EXAMPLE,'limits':{'maxTiles':1}},0)
        self.assertEqual(r['solverStatus'],'unknown');self.assertNotIn('tiles',r)
    def test_untemplated_irregular_region(self):
        r=self.run_job({'region':{'rows':['......###......']*4+['...............']*5+['...~~~~~~~~~...']},
            'start':{'x':2,'y':2},'end':{'x':13,'y':2},'distance':19,'text':'1','tolerance':0},3)
        self.assertEqual(r['solverStatus'],'feasible');self.assertEqual(r['stats']['tiles'],1)
        self.assertTrue(r['check']['controlsReplayed']);self.assertTrue(r['check']['bodyInRegion'])

    def test_w9_cannot_walk_a_four_cell_body_through_three_cell_gap(self):
        region={'rows':['......###......']*2+['...............']*3+['......###......']*2}
        base={'region':region,'text':'1','start':{'x':2,'y':3},'end':{'x':13,'y':3},'distance':11}
        r=self.run_job(base,0)
        self.assertEqual(r['solverStatus'],'unknown');self.assertNotIn('tiles',r)
        fixed=self.run_job({**base,'path':[base['start'],base['end']]},0)
        self.assertEqual(fixed['solverStatus'],'invalid');self.assertIn('4×4',fixed['message'])

if __name__=='__main__':unittest.main(verbosity=2)
