const {test} = require('node:test');
const assert = require('node:assert/strict');
const {websiteHost, summarize} = require('./review.js');
test('filters host, strips query data and counts response classes', () => {
  const lines = [200,401,403,404,503].map(status => JSON.stringify({host:'EXAMPLE.ORG',path:'/account?secret=x',status}));
  lines.push('null','bad',JSON.stringify({host:'other.org',path:'/',status:200}));
  assert.deepEqual(summarize(websiteHost('https://example.org/start'),lines.join('\n')), {
    rows:[{path:'/account',requests:5,denied:2,missing:1,errors:1}],matched:5,invalid:2,other:1
  });
});
test('rejects credentials and non-web URLs', () => {
  for (const url of ['ftp://example.org','https://a:b@example.org','example.org']) assert.throws(() => websiteHost(url));
});
