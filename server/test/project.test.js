import assert from 'node:assert/strict'
import { test } from 'node:test'
import mongoose from 'mongoose'
import { PROJECT_TABS } from '../src/config/constants.js'
import { Project } from '../src/models/Project.js'

const owner = new mongoose.Types.ObjectId()

test('tabs removed from the app are dropped from saved projects', async () => {
  // Code and Deployments used to be tabs; older projects may still list them.
  const project = Project.hydrate({ _id: new mongoose.Types.ObjectId(), owner, name: 'Shop', key: 'SHOP', tabs: ['summary', 'code', 'board', 'deployments'] })
  assert.deepEqual(project.toPublic().tabs, ['summary', 'board'])
  await project.validate()
  assert.deepEqual([...project.tabs], ['summary', 'board'])
})

test('a saved Releases tab becomes Members, in the same place', async () => {
  const project = Project.hydrate({ _id: new mongoose.Types.ObjectId(), owner, name: 'Shop', key: 'SHOP', tabs: ['summary', 'releases', 'board'] })
  assert.deepEqual(project.toPublic().tabs, ['summary', 'members', 'board'])
  await project.validate()
  assert.deepEqual([...project.tabs], ['summary', 'members', 'board'])
  // Never twice, if Members was already there.
  const both = Project.hydrate({ _id: new mongoose.Types.ObjectId(), owner, name: 'Shop', key: 'SHOP', tabs: ['members', 'releases'] })
  assert.deepEqual(both.toPublic().tabs, ['members'])
})

test('a project that only listed removed tabs shows every tab', () => {
  const project = Project.hydrate({ _id: new mongoose.Types.ObjectId(), owner, name: 'Shop', key: 'SHOP', tabs: ['code'] })
  assert.deepEqual(project.toPublic().tabs, PROJECT_TABS)
})

test('Reports and Members are tabs; Code, Deployments and Releases are not', () => {
  assert.ok(PROJECT_TABS.includes('reports'))
  assert.ok(PROJECT_TABS.includes('members'))
  for (const removed of ['code', 'deployments', 'releases']) assert.ok(!PROJECT_TABS.includes(removed))
})
