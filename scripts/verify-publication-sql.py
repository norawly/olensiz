"""Behavior checks against the real migrations, entirely in memory."""
import sqlite3
from pathlib import Path
c=sqlite3.connect(':memory:');c.execute('PRAGMA foreign_keys=ON')
for f in sorted(Path('worker/migrations').glob('*.sql')): c.executescript(f.read_text())
def game(i,owner=None):
 owner=owner or i
 c.execute('INSERT OR IGNORE INTO players VALUES (?,?)',(owner,0))
 c.execute('INSERT INTO games(id,owner,slice,answers,started) VALUES(?,?,?,?,?)',(i,owner,'random|normal|family','[]',0));c.commit()
def accept(i,now,net='network'):
 c.execute('UPDATE games SET submitted=1,result_nick=?,accepted_at=?,network_hash=?,publication_claim=? WHERE id=? AND submitted IS NULL',('Player',now,net,i,i))
 c.commit()
def rejects(fn,text):
 try: fn()
 except sqlite3.IntegrityError as e:
  c.rollback(); assert text in str(e),str(e)
 else: raise AssertionError('must reject '+text)
game('fast');rejects(lambda:accept('fast',9999),'publication-rate')
game('first','owner');game('second','owner')
accept('first',10000)
rejects(lambda:accept('second',19999,'different-network'),'publication-rate')
accept('second',20000,'different-network')
accept('second',20001,'different-network')
assert c.execute('SELECT COUNT(*) FROM publication_events').fetchone()[0]==2
for n in range(5): game(str(n));accept(str(n),20000)
game('seventh');rejects(lambda:accept('seventh',20000),'network-rate')
# Deleting a profile must not clear the network publication window.
c.execute('DELETE FROM players WHERE id=?',('0',));c.commit()
assert c.execute("SELECT 1 FROM players WHERE id='0'").fetchone() is None
rejects(lambda:accept('seventh',20000),'network-rate')
accept('seventh',80001)
# Zero finalization consumes no publication event.
game('zero');before=c.execute('SELECT COUNT(*) FROM publication_events').fetchone()[0]
c.execute("UPDATE games SET submitted=0,accepted_at=1 WHERE id='zero'");c.commit()
assert c.execute('SELECT COUNT(*) FROM publication_events').fetchone()[0]==before
rejects(lambda:c.execute("INSERT INTO scores VALUES('zero','global','s',0,'Zero',0,0)"),'zero-score')
# Counters follow insert/rename/cascade and ignore global/day scopes.
c.execute("INSERT INTO scores VALUES('owner','all:a','a',0,'Name',10,0)")
c.execute("INSERT INTO scores VALUES('owner','global','a',0,'Name',10,0)");c.commit()
assert c.execute('SELECT * FROM category_counts').fetchall()==[('a',1)]
c.execute("UPDATE scores SET slice='b' WHERE scope='all:a'");c.commit()
assert c.execute('SELECT * FROM category_counts').fetchall()==[('b',1)]
c.execute("DELETE FROM players WHERE id='owner'");c.commit()
assert c.execute('SELECT * FROM category_counts').fetchall()==[]
print('SQL guards passed: time boundary, owner cooldown, IP window, retry, cookie reset, zero, category counters/cascade.')
