import React, { useEffect, useState, useRef } from 'react';
import { View, StyleSheet, PermissionsAndroid, Platform, Image } from 'react-native';
import MapView, { PROVIDER_GOOGLE, Marker, Polyline } from 'react-native-maps';
import Geolocation from '@react-native-community/geolocation';
import polyline from '@mapbox/polyline';
import Config from 'react-native-config';

const STOP_LOCATION = {
  latitude: 17.3901,
  longitude: 78.4923,
};

const GOOGLE_MAPS_API_KEY = "AIzaSyAt59NjjnVtI5PfvhkQKFDLeBFfCTW-mxg";

const DISTANCE_THRESHOLD = 30; // meters
const TIME_THRESHOLD = 5000;   // ms

const MapScreen = () => {
  const [currentLocation, setCurrentLocation] = useState(null);
  const [currentHeading, setCurrentHeading] = useState(0);
  const [lastRouteOrigin, setLastRouteOrigin] = useState(null);
  const [routeCoordinates, setRouteCoordinates] = useState([]);
  const watchId = useRef(null);
  const mapRef = useRef(null);

  const lastRouteUpdateTime = useRef(Date.now());
  const lastRouteOriginRef = useRef(null);




  // 🔐 Request location permission
  const requestLocationPermission = async () => {
    try {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          {
            title: 'Location Permission',
            message: 'This app needs access to your location.',
            buttonNeutral: 'Ask Me Later',
            buttonNegative: 'Cancel',
            buttonPositive: 'OK',
          }
        );
        return granted === PermissionsAndroid.RESULTS.GRANTED;
      }
      return true;
    } catch (error) {
      console.log('Permission request error:', error);
      return false;
    }
  };

  // 📍 Get rider's initial location
  const getInitialLocation = async () => {
    try {
      const hasPermission = await requestLocationPermission();
      if (!hasPermission) {
        console.log('Location permission denied');
        return;
      }

      Geolocation.getCurrentPosition(
        position => {
          const { latitude, longitude } = position.coords;
          const location = { latitude, longitude };

          setCurrentLocation(location);
          setLastRouteOrigin(location);
          lastRouteOriginRef.current = location;  // Keep ref in sync

          console.log('RIDER LOCATION:', location);
        },
        error => {
          console.log('LOCATION ERROR:', error.code, error.message);
        },
        {
          enableHighAccuracy: false,
          timeout: 20000,
          maximumAge: 10000,
        }
      );
    } catch (error) {
      console.log('getInitialLocation error:', error);
    }
  };

  // 🧭 Fetch route from Directions API
  const fetchRoute = async (origin, destination) => {
    try {
      console.log('FETCHING ROUTE with API KEY:', GOOGLE_MAPS_API_KEY ? 'KEY EXISTS' : 'KEY MISSING');

      const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${origin.latitude},${origin.longitude}&destination=${destination.latitude},${destination.longitude}&mode=driving&key=${GOOGLE_MAPS_API_KEY}`;

      console.log('DIRECTIONS URL:', url);

      const response = await fetch(url);
      const data = await response.json();

      console.log('DIRECTIONS API RESPONSE:', JSON.stringify(data, null, 2));

      if (data.status !== 'OK') {
        console.log('DIRECTIONS API ERROR:', data.status, data.error_message);
        return;
      }

      if (!data.routes || !data.routes.length) {
        console.log('NO ROUTES FOUND');
        return;
      }

      const encodedPolyline = data.routes[0].overview_polyline.points;
      console.log('ENCODED POLYLINE:', encodedPolyline);

      // Decode polyline → LatLng[]
      const decodedPoints = polyline
        .decode(encodedPolyline)
        .map(point => ({
          latitude: point[0],
          longitude: point[1],
        }));

      console.log('DECODED POINTS COUNT:', decodedPoints.length);
      console.log('FIRST POINT:', decodedPoints[0]);
      console.log('LAST POINT:', decodedPoints[decodedPoints.length - 1]);

      setRouteCoordinates(decodedPoints);
      setLastRouteOrigin(origin);
      lastRouteOriginRef.current = origin;  // Keep ref in sync
      lastRouteUpdateTime.current = Date.now();
      console.log('ROUTE UPDATED - New origin:', origin);
    } catch (error) {
      console.log('DIRECTIONS ERROR:', error);
    }
  };


  const getDistanceInMeters = (a, b) => {
    const toRad = v => (v * Math.PI) / 180;
    const R = 6371000;

    const dLat = toRad(b.latitude - a.latitude);
    const dLon = toRad(b.longitude - a.longitude);

    const lat1 = toRad(a.latitude);
    const lat2 = toRad(b.latitude);

    const x =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2) *
      Math.cos(lat1) *
      Math.cos(lat2);

    return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  };

  const startLocationWatch = async () => {
    const hasPermission = await requestLocationPermission();
    if (!hasPermission) return;

    watchId.current = Geolocation.watchPosition(
      position => {
        const newLocation = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
        const heading = position.coords.heading || 0;  // heading can be null when stationary

        // 🔄 Update rider marker and heading
        setCurrentLocation(newLocation);
        setCurrentHeading(heading);
        if (mapRef.current) {
          mapRef.current.animateCamera(
            {
              center: newLocation,
              zoom: 17,
              pitch: 45,
              heading: heading,
            },
            { duration: 500 }
          );
        }

        // Use ref to get latest value (avoids stale closure)
        const routeOrigin = lastRouteOriginRef.current;

        if (routeOrigin) {
          const distance = getDistanceInMeters(routeOrigin, newLocation);
          const timeDiff = Date.now() - lastRouteUpdateTime.current;

          console.log(`REROUTE CHECK: distance=${distance.toFixed(1)}m, timeDiff=${timeDiff}ms`);

          if (distance >= DISTANCE_THRESHOLD && timeDiff >= TIME_THRESHOLD) {
            console.log('TRIGGERING REROUTE!');
            fetchRoute(newLocation, STOP_LOCATION);
          }
        }

        console.log('RIDER MOVED:', newLocation);
      },
      error => {
        console.log('WATCH ERROR:', error);
      },
      {
        enableHighAccuracy: true,
        distanceFilter: 5,   // meters
        interval: 2000,
        fastestInterval: 1000,
      }
    );
  };

  // 🧹 Cleanup GPS watcher
  const stopLocationWatch = () => {
    if (watchId.current !== null) {
      Geolocation.clearWatch(watchId.current);
    }
  };

  // Initial setup
  useEffect(() => {
    getInitialLocation();
    startLocationWatch();

    return () => {
      stopLocationWatch();
    };
  }, []);

  // 🚀 Fetch route only once when we get the initial location
  useEffect(() => {
    if (lastRouteOrigin && routeCoordinates.length === 0) {
      console.log('TRIGGERING FETCH ROUTE with origin:', lastRouteOrigin);
      fetchRoute(lastRouteOrigin, STOP_LOCATION);
    }
  }, [lastRouteOrigin]);

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        provider={PROVIDER_GOOGLE}
        style={styles.map}
        initialRegion={{
          latitude: 17.385044,
          longitude: 78.486671,
          latitudeDelta: 0.05,
          longitudeDelta: 0.05,
        }}
        showsMyLocationButton={false}
        followsUserLocation={false}
      >
        {/* STOP MARKER */}
        <Marker
          coordinate={STOP_LOCATION}
          title="Drop Location"
        />

        {/* START / RIDER MARKER */}
        {currentLocation && (
          <Marker
            coordinate={currentLocation}
            anchor={{ x: 0.5, y: 0.5 }}
            rotation={currentHeading}
            flat={true}
            title="You"
          >
            <Image
              source={require('./assets/bike-icon.png')}
              style={{ width: 80, height: 80 }}
              resizeMode="contain"
            />
          </Marker>
        )}

        {/* ROUTE POLYLINE */}
        {routeCoordinates.length > 0 && (
          <Polyline
            coordinates={routeCoordinates}
            strokeWidth={5}
            strokeColor="#1E90FF"
          />
        )}
      </MapView>
    </View>
  );
};

export default MapScreen;

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  map: {
    flex: 1,
  },
});
