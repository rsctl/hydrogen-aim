#pragma once
#include <array>
#include <cstdint>
#include "aim_core.hpp"

namespace aim
{
    // Learns degrees per mouse count for one axis from ordinary play: mouse counts against camera angle.
    class axis_learner_t
    {
    public:
        void reset( ) { size_ = 0; agreed_ = 0; }
        // Forgets the play being measured, not what is already known.
        void drop( ) { size_ = 0; }

        // Once per game frame. True when `out` got a new value.
        int lag( ) const { return lag_; }
        bool sure( ) const { return agreed_ >= 2; }
        bool add( double counts, float angle, float& out )
        {
            if ( size_ ) total_ += wrap( angle - last_ ); else total_ = 0.0;
            last_ = angle;
            counts_[ size_ ] = counts;
            angles_[ size_ ] = total_;
            if ( ++size_ < window ) return false;
            size_ = 0;

            // The camera shows a mouse movement a few frames late, so every delay is tried and the best fit wins.
            double best = 0.0, slope = 0.0;
            int late = 0;
            for ( int lag = 0; lag <= max_lag; lag++ )
            {
                double cc = 0.0, ca = 0.0, aa = 0.0, moved = 0.0;
                for ( int i = max_lag + stride; i < window; i++ )
                {
                    const double c = counts_[ i - lag ] - counts_[ i - lag - stride ], a = angles_[ i ] - angles_[ i - stride ];
                    cc += c * c; ca += c * a; aa += a * a; moved += std::fabs( c );
                }
                if ( cc <= 0.0 || aa <= 0.0 || moved / stride < min_counts ) continue;
                const double fit = ca * ca / ( cc * aa );
                if ( fit > best ) { best = fit; slope = ca / cc; late = lag; }
            }
            if ( best < 0.98 || std::fabs( slope ) < 0.00005 || std::fabs( slope ) > 5.0 ) return false;

            lag_ = late;
            // Two windows in a row must agree before anything changes.
            const bool same = agreed_ > 0 && std::fabs( slope - candidate_ ) < std::fabs( candidate_ ) * 0.05;
            candidate_ = same ? ( candidate_ * agreed_ + slope ) / ( agreed_ + 1 ) : slope;
            agreed_ = same ? std::min( agreed_ + 1, 8 ) : 1;
            if ( agreed_ < 2 || std::fabs( candidate_ - out ) < std::fabs( out ) * 0.03 ) return false;
            out = static_cast< float >( candidate_ );
            return true;
        }

    private:
        static constexpr int window = 96, stride = 12, max_lag = 8;
        static constexpr double min_counts = 40.0;
        std::array< double, window > counts_{ }, angles_{ };
        double total_ = 0.0, candidate_ = 0.0;
        float last_ = 0.f;
        int size_ = 0, agreed_ = 0, lag_ = 2;
    };

    class learner_t
    {
    public:
        void reset( ) { yaw_.reset( ); pitch_.reset( ); }
        void drop( ) { yaw_.drop( ); pitch_.drop( ); }
        bool add( double x, double y, const kvk::camera_t& c, sensitivity_t& s )
        {
            bool changed = yaw_.add( x, c.yaw, s.yaw );
            // The game stops the camera near straight up and down.
            if ( std::fabs( wrap( c.pitch ) ) > 80.f ) pitch_.reset( ); else changed |= pitch_.add( y, c.pitch, s.pitch );
            return changed;
        }
        // Game frames from a move sent to the camera showing it.
        int delay( ) const { return yaw_.lag( ); }
        bool sure( ) const { return yaw_.sure( ); }
    private:
        axis_learner_t yaw_, pitch_;
    };

    // The game puts the camera straight when a run begins. That turn is not from the mouse, so it says nothing about the sensitivity.
    class snap_t
    {
    public:
        bool see( double x, double y, const kvk::camera_t& c, const sensitivity_t& s )
        {
            bool snap = false;
            if ( known_ )
            {
                asked_ = asked_ * 0.8 + std::hypot( ( x - x_ ) * s.yaw, ( y - y_ ) * s.pitch );
                const double turned = std::hypot( wrap( c.yaw - yaw_ ), wrap( c.pitch - pitch_ ) );
                snap = turned > 3.0 && asked_ < 0.3 * turned;
            }
            x_ = x; y_ = y; yaw_ = c.yaw; pitch_ = c.pitch; known_ = true;
            return snap;
        }
    private:
        double x_ = 0.0, y_ = 0.0, asked_ = 0.0;
        float yaw_ = 0.f, pitch_ = 0.f;
        bool known_ = false;
    };

    // First check, within a few frames: how far the camera turned against how far it should have.
    // Catches a value that is several times off before a whole window of play has been measured.
    class first_check_t
    {
    public:
        void reset( ) { asked_ = turned_ = 0.0; size_ = 0; }
        // Factor to apply to the sensitivity, 0 while there is nothing to change.
        float add( double x, double y, const kvk::camera_t& c, const sensitivity_t& s )
        {
            float factor = 0.f;
            if ( size_++ )
            {
                asked_ += std::hypot( ( x - x_ ) * s.yaw, ( y - y_ ) * s.pitch );
                turned_ += std::hypot( wrap( c.yaw - yaw_ ), wrap( c.pitch - pitch_ ) );
                const double k = turned_ / std::max( 1e-6, asked_ );
                if ( turned_ > 1.0 && asked_ > 0.02 && k > 1.8 ) factor = static_cast< float >( k );
                else if ( asked_ > 12.0 && turned_ > 0.02 && k < 0.5 ) factor = static_cast< float >( k );
            }
            x_ = x; y_ = y; yaw_ = c.yaw; pitch_ = c.pitch;
            if ( factor || asked_ > 40.0 ) { reset( ); }
            return factor;
        }
    private:
        double asked_ = 0.0, turned_ = 0.0, x_ = 0.0, y_ = 0.0;
        float yaw_ = 0.f, pitch_ = 0.f;
        int size_ = 0;
    };
}
