require('dotenv').config();
const express = require('express');
const cors = require('cors');
const admin = require('firebase-admin');
const axios = require('axios');

// Initialize Firebase Admin with service account
const serviceAccount = require('./serviceAccountKey.json');
admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  // If you need Storage, you can add your storageBucket here
  storageBucket: 'qr-upload-app-197fe.firebasestorage.app'
});

const db = admin.firestore();
const app = express();

app.use(cors());              // Allow requests from your frontend
app.use(express.json());      // Parse JSON bodies

// Helper: get photo limit based on plan
function getPhotoLimit(plan) {
  const limits = {
    free: 5,
    '50': 50,
    '150': 150,
    '500': 500
  };
  return limits[plan] || 'unlimited';
}

// Helper: get amount for plan (in cents)
function getAmountForPlan(plan) {
  const amounts = {
    free: 0,
    '50': 15000,   // R150
    '150': 25000,  // R250
    '500': 50000   // R500
  };
  return amounts[plan] || 9900; // default to R99 (unlimited)
}

// Verify Paystack payment
async function verifyPaystackPayment(reference) {
  try {
    const response = await axios.get(
      `https://api.paystack.co/transaction/verify/${reference}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`
        }
      }
    );
    return response.data.data.status === 'success';
  } catch (error) {
    console.error('Paystack verification error:', error.response?.data || error.message);
    return false;
  }
}

// Registration endpoint
app.post('/api/register', async (req, res) => {
  const { email, password, plan, paymentReference } = req.body;

  // Basic validation
  if (!email || !password || !plan) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  try {
    // For paid plans, verify the payment
    if (plan !== 'free') {
      if (!paymentReference) {
        return res.status(400).json({ error: 'Payment reference required for paid plan' });
      }
      const isValid = await verifyPaystackPayment(paymentReference);
      if (!isValid) {
        return res.status(400).json({ error: 'Payment verification failed' });
      }
    }

    // Create user in Firebase Authentication
    const user = await admin.auth().createUser({
      email,
      password,
      emailVerified: false
    });

    // Save user data to Firestore
    await db.collection('users').doc(user.uid).set({
      email,
      plan,
      photos_limit: getPhotoLimit(plan),
      event_name: `My ${plan} Event`,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      isAdmin: false
    });

    // If paid, save payment record
    if (plan !== 'free') {
      await db.collection('payments').add({
        reference: paymentReference,
        email,
        amount: getAmountForPlan(plan),
        status: 'success',
        userId: user.uid,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });
    }

    console.log(`✅ New user registered: ${email} (${plan})`);
    res.json({ success: true, userId: user.uid });

  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: error.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Backend server running on port ${PORT}`);
});