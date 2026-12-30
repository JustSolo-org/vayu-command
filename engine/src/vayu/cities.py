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
    country: str = "IN"
    region: str | None = None
    scope: str = "india"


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

# World context cities: they share the same table and snapshot shape as the Indian cities but are
# display-only context (scope="world"). The national summary, watchlist and assistant stay
# India-only.
WORLD_CITIES: tuple[City, ...] = (
    City("tokyo", "Tokyo", "Japan", 35.6762, 139.6503, "JP", "Asia", "world"),
    City("osaka", "Osaka", "Japan", 34.6937, 135.5023, "JP", "Asia", "world"),
    City("seoul", "Seoul", "South Korea", 37.5665, 126.9780, "KR", "Asia", "world"),
    City("beijing", "Beijing", "China", 39.9042, 116.4074, "CN", "Asia", "world"),
    City("shanghai", "Shanghai", "China", 31.2304, 121.4737, "CN", "Asia", "world"),
    City("hong-kong", "Hong Kong", "Hong Kong", 22.3193, 114.1694, "HK", "Asia", "world"),
    City("singapore", "Singapore", "Singapore", 1.3521, 103.8198, "SG", "Asia", "world"),
    City("bangkok", "Bangkok", "Thailand", 13.7563, 100.5018, "TH", "Asia", "world"),
    City("hanoi", "Hanoi", "Vietnam", 21.0278, 105.8342, "VN", "Asia", "world"),
    City(
        "ho-chi-minh-city", "Ho Chi Minh City", "Vietnam", 10.8231, 106.6297, "VN", "Asia", "world"
    ),
    City("jakarta", "Jakarta", "Indonesia", -6.2088, 106.8456, "ID", "Asia", "world"),
    City("manila", "Manila", "Philippines", 14.5995, 120.9842, "PH", "Asia", "world"),
    City("kuala-lumpur", "Kuala Lumpur", "Malaysia", 3.1390, 101.6869, "MY", "Asia", "world"),
    City("dhaka", "Dhaka", "Bangladesh", 23.8103, 90.4125, "BD", "Asia", "world"),
    City("karachi", "Karachi", "Pakistan", 24.8607, 67.0011, "PK", "Asia", "world"),
    City("lahore", "Lahore", "Pakistan", 31.5204, 74.3587, "PK", "Asia", "world"),
    City("kathmandu", "Kathmandu", "Nepal", 27.7172, 85.3240, "NP", "Asia", "world"),
    City("colombo", "Colombo", "Sri Lanka", 6.9271, 79.8612, "LK", "Asia", "world"),
    City("dubai", "Dubai", "United Arab Emirates", 25.2048, 55.2708, "AE", "Asia", "world"),
    City("riyadh", "Riyadh", "Saudi Arabia", 24.7136, 46.6753, "SA", "Asia", "world"),
    City("tehran", "Tehran", "Iran", 35.6892, 51.3890, "IR", "Asia", "world"),
    City("istanbul", "Istanbul", "Türkiye", 41.0082, 28.9784, "TR", "Asia", "world"),
    City("moscow", "Moscow", "Russia", 55.7558, 37.6173, "RU", "Europe", "world"),
    City("london", "London", "United Kingdom", 51.5072, -0.1276, "GB", "Europe", "world"),
    City("paris", "Paris", "France", 48.8566, 2.3522, "FR", "Europe", "world"),
    City("berlin", "Berlin", "Germany", 52.5200, 13.4050, "DE", "Europe", "world"),
    City("madrid", "Madrid", "Spain", 40.4168, -3.7038, "ES", "Europe", "world"),
    City("rome", "Rome", "Italy", 41.9028, 12.4964, "IT", "Europe", "world"),
    City("amsterdam", "Amsterdam", "Netherlands", 52.3676, 4.9041, "NL", "Europe", "world"),
    City("warsaw", "Warsaw", "Poland", 52.2297, 21.0122, "PL", "Europe", "world"),
    City("stockholm", "Stockholm", "Sweden", 59.3293, 18.0686, "SE", "Europe", "world"),
    City("athens", "Athens", "Greece", 37.9838, 23.7275, "GR", "Europe", "world"),
    City("lisbon", "Lisbon", "Portugal", 38.7223, -9.1393, "PT", "Europe", "world"),
    City(
        "new-york", "New York", "United States", 40.7128, -74.0060, "US", "North America", "world"
    ),
    City(
        "los-angeles",
        "Los Angeles",
        "United States",
        34.0522,
        -118.2437,
        "US",
        "North America",
        "world",
    ),
    City("chicago", "Chicago", "United States", 41.8781, -87.6298, "US", "North America", "world"),
    City("houston", "Houston", "United States", 29.7604, -95.3698, "US", "North America", "world"),
    City("toronto", "Toronto", "Canada", 43.6532, -79.3832, "CA", "North America", "world"),
    City("vancouver", "Vancouver", "Canada", 49.2827, -123.1207, "CA", "North America", "world"),
    City("mexico-city", "Mexico City", "Mexico", 19.4326, -99.1332, "MX", "North America", "world"),
    City("sao-paulo", "São Paulo", "Brazil", -23.5505, -46.6333, "BR", "South America", "world"),
    City(
        "rio-de-janeiro",
        "Rio de Janeiro",
        "Brazil",
        -22.9068,
        -43.1729,
        "BR",
        "South America",
        "world",
    ),
    City(
        "buenos-aires",
        "Buenos Aires",
        "Argentina",
        -34.6037,
        -58.3816,
        "AR",
        "South America",
        "world",
    ),
    City("bogota", "Bogotá", "Colombia", 4.7110, -74.0721, "CO", "South America", "world"),
    City("lima", "Lima", "Peru", -12.0464, -77.0428, "PE", "South America", "world"),
    City("santiago", "Santiago", "Chile", -33.4489, -70.6693, "CL", "South America", "world"),
    City("cairo", "Cairo", "Egypt", 30.0444, 31.2357, "EG", "Africa", "world"),
    City("lagos", "Lagos", "Nigeria", 6.5244, 3.3792, "NG", "Africa", "world"),
    City("nairobi", "Nairobi", "Kenya", -1.2921, 36.8219, "KE", "Africa", "world"),
    City(
        "johannesburg", "Johannesburg", "South Africa", -26.2041, 28.0473, "ZA", "Africa", "world"
    ),
    City("accra", "Accra", "Ghana", 5.6037, -0.1870, "GH", "Africa", "world"),
    City("addis-ababa", "Addis Ababa", "Ethiopia", 9.0300, 38.7400, "ET", "Africa", "world"),
    City("casablanca", "Casablanca", "Morocco", 33.5731, -7.5898, "MA", "Africa", "world"),
    City("sydney", "Sydney", "Australia", -33.8688, 151.2093, "AU", "Oceania", "world"),
    City("melbourne", "Melbourne", "Australia", -37.8136, 144.9631, "AU", "Oceania", "world"),
    City("auckland", "Auckland", "New Zealand", -36.8509, 174.7645, "NZ", "Oceania", "world"),
)

ALL_CITIES: tuple[City, ...] = CITIES + WORLD_CITIES
ALL_CITY_BY_ID: dict[str, City] = {city.id: city for city in ALL_CITIES}

# South Asia box used for fire detections. Transboundary fires matter, so it is intentionally
# wider than India's national outline.
SOUTH_ASIA_BBOX = {"west": 60.0, "south": 5.0, "east": 100.0, "north": 38.0}

assert len(CITIES) == 40
assert len(CITY_BY_ID) == 40
assert len(WORLD_CITIES) == 56
assert len(ALL_CITIES) == len(ALL_CITY_BY_ID) == 96
