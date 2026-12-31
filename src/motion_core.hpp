#pragma once
#include <cmath>

namespace motion
{
    struct vec2 { float x = 0.f, y = 0.f; };

    inline float length( const vec2& v ) { return std::hypot( v.x, v.y ); }

    // Keeps the fraction that does not fit in a whole count, so slow moves are not lost.
    struct carry_t
    {
        float x = 0.f, y = 0.f;

        void take( const vec2& counts, int& ix, int& iy )
        {
            x += counts.x;
            y += counts.y;
            ix = static_cast< int >( x );
            iy = static_cast< int >( y );
            x -= ix;
            y -= iy;
        }

        void reset( ) { x = y = 0.f; }
    };
}
