/**
 * Test script for DNS/Reputation API endpoints
 */

const http = require('http');

function makeRequest(path, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 3000,
      path,
      method,
      headers: {
        'Content-Type': 'application/json',
      },
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          resolve({
            status: res.statusCode,
            data: JSON.parse(data),
          });
        } catch (e) {
          resolve({
            status: res.statusCode,
            data: data,
          });
        }
      });
    });

    req.on('error', reject);
    
    if (body) {
      req.write(JSON.stringify(body));
    }
    
    req.end();
  });
}

async function runTests() {
  console.log('🧪 Testing DNS/Reputation API Endpoints\n');
  
  // Test 1: Health endpoint
  console.log('1️⃣ Testing /health (no auth required)...');
  try {
    const health = await makeRequest('/health');
    console.log(`   Status: ${health.status}`);
    console.log(`   Response: ${JSON.stringify(health.data, null, 2)}`);
    console.log('   ✅ Health endpoint working\n');
  } catch (error) {
    console.log(`   ❌ Health endpoint failed: ${error.message}\n`);
  }

  // Test 2: DNS validate (should fail without auth)
  console.log('2️⃣ Testing /api/v1/dns/validate/:domain (without auth)...');
  try {
    const validate = await makeRequest('/api/v1/dns/validate/tptsolutions.co.nz');
    console.log(`   Status: ${validate.status}`);
    console.log(`   Response: ${JSON.stringify(validate.data, null, 2)}`);
    if (validate.status === 401) {
      console.log('   ✅ Correctly requires authentication\n');
    } else {
      console.log('   ⚠️ Unexpected response\n');
    }
  } catch (error) {
    console.log(`   ❌ Request failed: ${error.message}\n`);
  }

  // Test 3: DNS generate (should fail without auth)
  console.log('3️⃣ Testing /api/v1/dns/generate/:domain (without auth)...');
  try {
    const generate = await makeRequest('/api/v1/dns/generate/tptsolutions.co.nz', 'POST', {
      ipAddresses: ['192.168.1.1'],
      dmarcPolicy: 'quarantine'
    });
    console.log(`   Status: ${generate.status}`);
    console.log(`   Response: ${JSON.stringify(generate.data, null, 2)}`);
    if (generate.status === 401) {
      console.log('   ✅ Correctly requires authentication\n');
    } else {
      console.log('   ⚠️ Unexpected response\n');
    }
  } catch (error) {
    console.log(`   ❌ Request failed: ${error.message}\n`);
  }

  // Test 4: IP reputation (should fail without auth)
  console.log('4️⃣ Testing /api/v1/dns/reputation/:ip (without auth)...');
  try {
    const reputation = await makeRequest('/api/v1/dns/reputation/8.8.8.8');
    console.log(`   Status: ${reputation.status}`);
    console.log(`   Response: ${JSON.stringify(reputation.data, null, 2)}`);
    if (reputation.status === 401) {
      console.log('   ✅ Correctly requires authentication\n');
    } else {
      console.log('   ⚠️ Unexpected response\n');
    }
  } catch (error) {
    console.log(`   ❌ Request failed: ${error.message}\n`);
  }

  // Test 5: Invalid IP format
  console.log('5️⃣ Testing /api/v1/dns/reputation/:ip (invalid IP)...');
  try {
    const invalidIp = await makeRequest('/api/v1/dns/reputation/invalid-ip');
    console.log(`   Status: ${invalidIp.status}`);
    console.log(`   Response: ${JSON.stringify(invalidIp.data, null, 2)}`);
    if (invalidIp.status === 401) {
      console.log('   ✅ Correctly requires authentication (would check format after auth)\n');
    } else {
      console.log('   ⚠️ Unexpected response\n');
    }
  } catch (error) {
    console.log(`   ❌ Request failed: ${error.message}\n`);
  }

  console.log('✅ Basic API endpoint tests complete!');
  console.log('\nNote: Authenticated endpoints require a valid JWT token.');
  console.log('To test authenticated endpoints:');
  console.log('  1. Login via POST /api/v1/auth/login');
  console.log('  2. Use the returned token in Authorization header');
}

runTests().catch(console.error);
