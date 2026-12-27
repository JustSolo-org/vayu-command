"""The 40-city monitoring frame. Coordinates are WGS84 and deliberately stable: they are
the join key between every upstream source, the model store, and the map."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class City:
    id: str
    name: str
    state: str
    lat: float
    lon: float


CITIES: tuple[City, ...] = (
    City("delhi", "Delhi", "Delhi", 28.6139, 77.2090),
    City("mumbai", "Mumbai", "Maharashtra", 19.0760, 72.8777),
    City("kolkata", "Kolkata", "West Bengal", 22.5726, 88.3639),
    City("chennai", "Chennai", "Tamil Nadu", 13.0827, 80.2707),
    City("bengaluru", "Bengaluru", "Karnataka", 12.9716, 77.5946),
    City("hyderabad", "Hyderabad", "Telangana", 17.3850, 78.4867),
    City("ahmedabad", "Ahmedabad", "Gujarat", 23.0225, 72.5714),
    City("pune", "Pune", "Maharashtra", 18.5204, 73.8567),
    City("surat", "Surat", "Gujarat", 21.1702, 72.8311),
    City("jaipur", "Jaipur", "Rajasthan", 26.9124, 75.7873),
    City("lucknow", "Lucknow", "Uttar Pradesh", 26.8467, 80.9462),
    City("kanpur", "Kanpur", "Uttar Pradesh", 26.4499, 80.3319),
    City("nagpur", "Nagpur", "Maharashtra", 21.1458, 79.0882),
    City("indore", "Indore", "Madhya Pradesh", 22.7196, 75.8577),
    City("bhopal", "Bhopal", "Madhya Pradesh", 23.2599, 77.4126),
    City("patna", "Patna", "Bihar", 25.5941, 85.1376),
    City("varanasi", "Varanasi", "Uttar Pradesh", 25.3176, 82.9739),
    City("agra", "Agra", "Uttar Pradesh", 27.1767, 78.0081),
    City("amritsar", "Amritsar", "Punjab", 31.6340, 74.8723),
    City("ludhiana", "Ludhiana", "Punjab", 30.9010, 75.8573),
    City("chandigarh", "Chandigarh", "Chandigarh", 30.7333, 76.7794),
    City("gurugram", "Gurugram", "Haryana", 28.4595, 77.0266),
    City("ghaziabad", "Ghaziabad", "Uttar Pradesh", 28.6692, 77.4538),
    City("noida", "Noida", "Uttar Pradesh", 28.5355, 77.3910),
    City("visakhapatnam", "Visakhapatnam", "Andhra Pradesh", 17.6868, 83.2185),
    City("vijayawada", "Vijayawada", "Andhra Pradesh", 16.5062, 80.6480),
    City("kochi", "Kochi", "Kerala", 9.9312, 76.2673),
    City("thiruvananthapuram", "Thiruvananthapuram", "Kerala", 8.5241, 76.9366),
    City("coimbatore", "Coimbatore", "Tamil Nadu", 11.0168, 76.9558),
    City("madurai", "Madurai", "Tamil Nadu", 9.9252, 78.1198),
    City("mysuru", "Mysuru", "Karnataka", 12.2958, 76.6394),
    City("guwahati", "Guwahati", "Assam", 26.1445, 91.7362),
    City("bhubaneswar", "Bhubaneswar", "Odisha", 20.2961, 85.8245),
    City("raipur", "Raipur", "Chhattisgarh", 21.2514, 81.6296),
    City("ranchi", "Ranchi", "Jharkhand", 23.3441, 85.3096),
    City("dehradun", "Dehradun", "Uttarakhand", 30.3165, 78.0322),
    City("jammu", "Jammu", "Jammu and Kashmir", 32.7266, 74.8570),
    City("srinagar", "Srinagar", "Jammu and Kashmir", 34.0837, 74.7973),
    City("shimla", "Shimla", "Himachal Pradesh", 31.1048, 77.1734),
    City("shillong", "Shillong", "Meghalaya", 25.5788, 91.8933),
)

CITY_BY_ID: dict[str, City] = {city.id: city for city in CITIES}

# South Asia box used for fire detections. Transboundary fires matter, so it is intentionally
# wider than India's national outline.
SOUTH_ASIA_BBOX = {"west": 60.0, "south": 5.0, "east": 100.0, "north": 38.0}

assert len(CITIES) == 40
assert len(CITY_BY_ID) == 40
